/**
 * 动画运行时：AnimationPlayer（单目标状态机播放器）+ AnimationService（VM 服务）。
 *
 * 【v1 驱动范围】
 * bind(target) 后每 tick：
 * - 根骨世界变换 → target.x / y / rotation（度）/ scaleX / scaleY（对象级驱动）；
 * - 全部骨骼世界变换写 target.effects['anim:bone:<骨骼名>:x' | ':y' | ':rotation' |
 *   ':scaleX' | ':scaleY']，供 UI 调试与渲染层扩展读取。
 *
 * 【v2 蒙皮渲染（skinning.ts，本文件提供位姿源）】
 * 骨架可经 bindings 绑定对象节点、parts 声明蒙皮部件；engine 的 part provider
 * （register 时注册）按 partPoseOf/skinningPoseOf 取骨世界位姿逐部件渲染。
 * 未播放也返回静态默认位姿——静止也要能显示部件。AnimationService 构造时自动
 * 登记为模块级蒙皮位姿源（宿主无需额外接线）。
 *
 * 【服务注入集成点（apps 层负责）】
 * 模块 register(ctx { hub}) 拿不到 VM（hub 只有注册表）。运行时集成方式：
 * editor-runtime（apps/editor 的运行时组装）或 packager runtime-boot 在启动 VM 时：
 *
 *   const svc = new AnimationService();
 *   svc.loadDoc(doc);                      // 收集 doc.animations 中 ff.skeleton-2d/1 与 /2 资产
 *   svc.setVarProbe((name) => readGlobalVarByName(name));  // '变量:名>数字' 条件求值
 *   vm.services.set('animation', svc);     // 积木经 services.get('animation') 取用
 *   // 每帧驱动（与 vm.step 同循环）：svc.tick(deltaMs);
 *
 * blocks.ts 的积木实现只查 services.get('animation')，无服务时 warn 一次并 no-op。
 */
import type { ProjectDoc, TargetApi } from '@failfish-studio/core';
import type { AnimationClip, AnimationState, SkeletonData } from './model';
import { isSkeletonFormat } from './model';
import { blendPose, defaultPoseMapOf, poseAt, type BonePose } from './pose';
import { getSkinningService, setSkinningService } from './skinning';

/** VM 服务定位器键 */
export const ANIMATION_SERVICE_KEY = 'animation';

/** effects 桥键前缀：anim:bone:<骨骼名>:<字段> */
export const BONE_EFFECT_PREFIX = 'anim:bone';

export function boneEffectKey(boneName: string, field: 'x' | 'y' | 'rotation' | 'scaleX' | 'scaleY'): string {
  return `${BONE_EFFECT_PREFIX}:${boneName}:${field}`;
}

/** '变量:名字>数字' 条件的变量读取器（宿主注入；返回 undefined/NaN 视为不满足） */
export type VarProbe = (name: string) => number | undefined;

/** 状态切换回调 */
export type StateChangeHandler = (from: string | null, to: string) => void;

interface FadeSnapshot {
  clipId: string;
  stateId: string | null;
  timeMs: number;
  speed: number;
  poses: BonePose[];
}

/** 播放器配置 */
export interface AnimationPlayerOptions {
  /** 状态/片段切换的混合时长（默认 150ms） */
  crossfadeMs?: number;
}

/**
 * 单目标动画播放器：状态机 + 片段播放 + crossfade 混合。
 * 未 load 骨架或未 bind 目标时全部方法安全 no-op。
 */
export class AnimationPlayer {
  private skeleton: SkeletonData | null = null;
  private target: TargetApi | null = null;
  private varProbe: VarProbe | null = null;
  private readonly crossfadeMs: number;

  private stateId: string | null = null;
  private clipId: string | null = null;
  private timeMs = 0;
  private speed = 1;
  private _playing = false;
  /** 播放完成的片段轮数（「并等待」与「完成」转移的依据） */
  private _completedCount = 0;
  private fade: FadeSnapshot | null = null;
  private fadeRemaining = 0;

  /** 状态切换回调（from = 切换前状态 id，直接播放片段时为 null） */
  onStateChange: StateChangeHandler | null = null;

  constructor(opts: AnimationPlayerOptions = {}) {
    this.crossfadeMs = Math.max(0, opts.crossfadeMs ?? 150);
  }

  // ---------- 装配 ----------

  /** 载入骨架：重置为初始状态（不自动播放；play/switchState/sendSignal 启动） */
  load(skeleton: SkeletonData): void {
    this.skeleton = skeleton;
    this.stateId = skeleton.initialStateId ?? null;
    const state = this.currentState();
    this.clipId = state?.clipId ?? null;
    this.timeMs = 0;
    this.speed = state?.speed ?? 1;
    this._playing = false;
    this._completedCount = 0;
    this.fade = null;
    this.fadeRemaining = 0;
  }

  /** 清空骨架（停止播放） */
  unload(): void {
    this.load({ bones: [], clips: [], states: [], initialStateId: null });
    this.stateId = null;
    this.clipId = null;
  }

  bind(target: TargetApi): void {
    this.target = target;
  }

  unbind(): void {
    this.target = null;
  }

  /** '变量:名字>数字' 条件求值器（宿主注入读全局变量） */
  setVarProbe(fn: VarProbe | null): void {
    this.varProbe = fn;
  }

  // ---------- 状态查询 ----------

  get playing(): boolean {
    return this._playing;
  }

  get currentStateId(): string | null {
    return this.stateId;
  }

  get currentClipId(): string | null {
    return this.clipId;
  }

  get elapsedMs(): number {
    return this.timeMs;
  }

  get completedCount(): number {
    return this._completedCount;
  }

  get stateName(): string {
    return this.currentState()?.name ?? '';
  }

  /** crossfade 进行中返回混合权重（0..1，b = 新姿态的权重），否则 null */
  crossfadeWeight(): number | null {
    if (this.fade === null || this.crossfadeMs <= 0) return null;
    return 1 - this.fadeRemaining / this.crossfadeMs;
  }

  /** 最近一次 tick 的混合后姿态（未播放 / 未 load 返回 null） */
  currentPose(): BonePose[] | null {
    return this.lastPoses;
  }

  private lastPoses: BonePose[] | null = null;

  // ---------- 控制 ----------

  private clip(): AnimationClip | null {
    if (this.skeleton === null || this.clipId === null) return null;
    return this.skeleton.clips.find((c) => c.id === this.clipId) ?? null;
  }

  private currentState(): AnimationState | null {
    if (this.skeleton === null || this.stateId === null) return null;
    return this.skeleton.states.find((s) => s.id === this.stateId) ?? null;
  }

  /** 直接播放片段（按 id 或名；绕过状态机，当前状态置空）。找不到返回 false。 */
  play(clipIdOrName: string): boolean {
    const skeleton = this.skeleton;
    if (skeleton === null) return false;
    const clip = skeleton.clips.find((c) => c.id === clipIdOrName || c.name === clipIdOrName);
    if (clip === undefined) return false;
    this.beginSegment(clip.id, null, 0, 1);
    this._playing = true;
    return true;
  }

  /** 切换到状态机状态（按 id 或名）。找不到返回 false；切换即开始播放。 */
  switchState(stateIdOrName: string): boolean {
    const skeleton = this.skeleton;
    if (skeleton === null) return false;
    const state = skeleton.states.find((s) => s.id === stateIdOrName || s.name === stateIdOrName);
    if (state === undefined) return false;
    const clip = skeleton.clips.find((c) => c.id === state.clipId);
    if (clip === undefined) return false;
    const from = this.stateId;
    this.beginSegment(clip.id, state.id, 0, state.speed);
    this._playing = true;
    if (from !== state.id) this.onStateChange?.(from, state.id);
    return true;
  }

  /** 发送动画信号：当前状态的 '消息:xxx' 转移即时触发。返回是否发生切换。 */
  sendSignal(name: string): boolean {
    const state = this.currentState();
    const clip = this.clip();
    if (state === null || clip === null || !this._playing) return false;
    const target = state.transitions.find((tr) => tr.when === `消息:${name}` && this.exitElapsed(tr, clip));
    if (target === undefined) return false;
    return this.switchState(target.toStateId);
  }

  /** 停止播放（保留当前状态指针；下次 play/switchState 继续） */
  stop(): void {
    this._playing = false;
    this.fade = null;
    this.fadeRemaining = 0;
  }

  /** 返回「重播该片段直到完成一次」的完成谓词（「播放并等待」用） */
  playUntilDone(clipIdOrName: string): (() => boolean) | null {
    if (!this.play(clipIdOrName)) return null;
    const clipId = this.clipId;
    const expected = this._completedCount + 1;
    const self = this;
    return (): boolean =>
      self._completedCount >= expected || !self._playing || (clipId !== null && self.clipId !== clipId);
  }

  // ---------- 推进 ----------

  private exitElapsed(tr: { exitTime?: number }, clip: AnimationClip): boolean {
    if (tr.exitTime === undefined) return true;
    return this.timeMs >= tr.exitTime * clip.durationMs;
  }

  /** 求值非事件型转移条件（'变量:名>数字'；'消息:'/'完成' 由事件触发，此处恒 false） */
  private evalCondition(when: string): boolean {
    if (when.startsWith('变量:')) {
      const body = when.slice(3);
      const gt = body.indexOf('>');
      const lt = body.indexOf('<');
      const opAt = gt >= 0 ? (lt >= 0 ? Math.min(gt, lt) : gt) : lt;
      if (opAt <= 0) return false;
      const name = body.slice(0, opAt).trim();
      const threshold = Number(body.slice(opAt + 1).trim());
      const value = this.varProbe?.(name);
      if (value === undefined || !Number.isFinite(value) || !Number.isFinite(threshold)) return false;
      return body[opAt] === '>' ? value > threshold : value < threshold;
    }
    return false;
  }

  /** 换段公共入口：记录 crossfade 快照并重置时间 */
  private beginSegment(clipId: string, stateId: string | null, timeMs: number, speed: number): void {
    const skeleton = this.skeleton;
    if (skeleton === null) return;
    if (this.crossfadeMs > 0 && this.clipId !== null && this._playing) {
      const prevClip = this.clip();
      if (prevClip !== null) {
        this.fade = {
          clipId: prevClip.id,
          stateId: this.stateId,
          timeMs: this.timeMs,
          speed: this.speed,
          poses: poseAt(skeleton, prevClip, this.timeMs),
        };
        this.fadeRemaining = this.crossfadeMs;
      }
    }
    this.clipId = clipId;
    this.stateId = stateId;
    this.timeMs = timeMs;
    this.speed = speed;
  }

  /**
   * 推进一帧：时间前进 → 循环/完成处理 → '完成'/变量转移评估 →
   * crossfade 混合 → 写目标（对象级变换 + 逐骨 effects）。
   */
  tick(dtMs: number): void {
    const clip = this.clip();
    const skeleton = this.skeleton;
    if (skeleton === null || clip === null || !this._playing) {
      if (!this._playing) {
        this.fade = null;
        this.fadeRemaining = 0;
      }
      return;
    }
    const dt = Math.max(0, dtMs);
    this.timeMs += dt * this.speed;

    // 循环 / 完成
    let completedThisTick = false;
    if (this.timeMs >= clip.durationMs) {
      if (clip.loop) {
        this.timeMs %= clip.durationMs;
      } else {
        this.timeMs = clip.durationMs;
      }
      this._completedCount += 1;
      completedThisTick = true;
    }

    // 转移评估：'完成'（完成事件）与 '变量:名>数字'（逐帧求值）；
    // 切换后立即按新段 t=0 采样写出（下一帧起正常推进）
    const state = this.currentState();
    if (state !== null) {
      const fired = state.transitions.find((tr) => {
        if (!this.exitElapsed(tr, clip)) return false;
        if (tr.when === '完成') return completedThisTick;
        if (tr.when.startsWith('消息:')) return false;
        return this.evalCondition(tr.when);
      });
      if (fired !== undefined) this.switchState(fired.toStateId);
    } else if (completedThisTick && !clip.loop) {
      // 直播片段播完即停（保持末帧姿态）
      this._playing = false;
    }

    // crossfade：旧段继续前进，混合权重随时间上升
    if (this.fade !== null) {
      const fadeClip = skeleton.clips.find((c) => c.id === this.fade!.clipId);
      if (fadeClip === undefined) {
        this.fade = null;
        this.fadeRemaining = 0;
      } else {
        this.fade.timeMs = Math.min(this.fade.timeMs + dt * this.fade.speed, fadeClip.durationMs);
        this.fadeRemaining = Math.max(0, this.fadeRemaining - dt);
        if (this.fadeRemaining <= 0) {
          this.fade = null;
          this.fadeRemaining = 0;
        }
      }
    }

    // 姿态混合与写出（切换后重读当前片段；刚完成的这一帧仍写出末帧姿态）
    const activeClip = this.clip();
    if (activeClip === null || (!this._playing && !completedThisTick)) return;
    const current = poseAt(skeleton, activeClip, this.timeMs);
    let poses = current;
    if (this.fade !== null) {
      const w = this.crossfadeMs > 0 ? 1 - this.fadeRemaining / this.crossfadeMs : 1;
      poses = blendPose(this.fade.poses, current, Math.min(1, Math.max(0, w)));
    }
    this.lastPoses = poses;
    this.writeTarget(poses);
  }

  /** v1 写出：根骨 → 对象变换；全骨世界变换 → effects 调试桥 */
  private writeTarget(poses: readonly BonePose[]): void {
    const target = this.target;
    if (target === null || !target.exists) return;
    const skeleton = this.skeleton;
    const rootBone = skeleton?.bones.find((b) => b.parentId === null) ?? skeleton?.bones[0];
    const root = rootBone === undefined ? undefined : poses.find((p) => p.boneId === rootBone.id);
    if (root !== undefined) {
      target.x = root.worldX;
      target.y = root.worldY;
      target.rotation = root.worldRotation;
      target.scaleX = root.worldScaleX;
      target.scaleY = root.worldScaleY;
    }
    for (const pose of poses) {
      target.effects[boneEffectKey(pose.boneName, 'x')] = pose.worldX;
      target.effects[boneEffectKey(pose.boneName, 'y')] = pose.worldY;
      target.effects[boneEffectKey(pose.boneName, 'rotation')] = pose.worldRotation;
      target.effects[boneEffectKey(pose.boneName, 'scaleX')] = pose.worldScaleX;
      target.effects[boneEffectKey(pose.boneName, 'scaleY')] = pose.worldScaleY;
    }
  }
}

// ---------- VM 服务 ----------

/** 积木块经 services.get('animation') 消费的服务契约（AnimationService 实现） */
export interface AnimationServiceContract {
  /** 直播片段；目标未绑定骨架 / 片段不存在返回 false */
  play(target: TargetApi, clipIdOrName: string): boolean;
  /** 直播并返回完成谓词（供「播放并等待」逐帧轮询）；无法播放返回 null */
  playAndWait(target: TargetApi, clipIdOrName: string): (() => boolean) | null;
  /** 停止目标的动画 */
  stop(target: TargetApi): void;
  /** 切换状态机状态 */
  switchState(target: TargetApi, stateIdOrName: string): boolean;
  /** 发送动画信号 */
  sendSignal(target: TargetApi, name: string): boolean;
  /** 是否正在播放 */
  isPlaying(target: TargetApi): boolean;
  /** 当前状态名（直播片段 / 停止时为空串） */
  currentStateName(target: TargetApi): string;
}

/**
 * VM 动画服务：按目标惰性创建 AnimationPlayer，集中驱动（tick）。
 * 宿主注入方式见文件头「服务注入集成点」。
 */
export class AnimationService implements AnimationServiceContract {
  private players = new Map<string, { player: AnimationPlayer; target: TargetApi }>();
  /** 片段名/状态名 → 所属骨架（按资产名最后注册优先） */
  private skeletons: SkeletonData[] = [];
  private varProbe: VarProbe | null = null;

  constructor() {
    // v2 蒙皮桥：自动登记为模块级蒙皮位姿源（part provider 经 getSkinningService 读取；
    // 宿主可能先后创建多个实例，最后创建者生效，dispose 对称摘除）
    setSkinningService(this);
  }

  /** 从工程文档收集本模块动画资产（宿主在 loadDoc / 打开工程时调用；含 /1 兼容读取） */
  loadDoc(doc: ProjectDoc): void {
    this.skeletons = Object.values(doc.animations)
      .filter((a) => isSkeletonFormat(a.format) && typeof a.data === 'object' && a.data !== null)
      .map((a) => a.data as SkeletonData);
  }

  /** 直接提供骨架列表（测试 / 自定义宿主用） */
  setSkeletons(skeletons: readonly SkeletonData[]): void {
    this.skeletons = [...skeletons];
  }

  /** '变量:名字>数字' 条件求值器（透传给全部播放器） */
  setVarProbe(fn: VarProbe | null): void {
    this.varProbe = fn;
    for (const { player } of this.players.values()) player.setVarProbe(fn);
  }

  /** 取（或惰性创建并绑定）目标的播放器 */
  playerFor(target: TargetApi): AnimationPlayer {
    let entry = this.players.get(target.id);
    if (entry === undefined || entry.target !== target) {
      const player = new AnimationPlayer();
      if (this.varProbe !== null) player.setVarProbe(this.varProbe);
      player.bind(target);
      // 预载第一个骨架（单资产工程直接可用；多资产时 play/switchState 按名重载）
      const skeleton = this.skeletonFor('');
      if (skeleton !== undefined) player.load(skeleton);
      entry = { player, target };
      this.players.set(target.id, entry);
    }
    return entry.player;
  }

  /** 找到第一个包含该片段或状态的骨架；空名取第一个骨架 */
  private skeletonFor(clipOrStateName: string): SkeletonData | undefined {
    if (clipOrStateName === '') return this.skeletons[0];
    return this.skeletons.find(
      (sk) =>
        sk.clips.some((c) => c.id === clipOrStateName || c.name === clipOrStateName) ||
        sk.states.some((s) => s.id === clipOrStateName || s.name === clipOrStateName),
    );
  }

  /** 单资产场景：把骨架明确挂到目标（面板预览等） */
  loadSkeletonFor(target: TargetApi, skeleton: SkeletonData): void {
    this.playerFor(target).load(skeleton);
  }

  play(target: TargetApi, clipIdOrName: string): boolean {
    if (!target.exists) return false;
    const player = this.playerFor(target);
    if (!player.play(clipIdOrName)) {
      const skeleton = this.skeletonFor(clipIdOrName);
      if (skeleton === undefined) return false;
      player.load(skeleton);
      return player.play(clipIdOrName);
    }
    return true;
  }

  playAndWait(target: TargetApi, clipIdOrName: string): (() => boolean) | null {
    if (!this.play(target, clipIdOrName)) return null;
    return this.playerFor(target).playUntilDone(clipIdOrName);
  }

  stop(target: TargetApi): void {
    this.players.get(target.id)?.player.stop();
  }

  switchState(target: TargetApi, stateIdOrName: string): boolean {
    if (!target.exists) return false;
    const player = this.playerFor(target);
    if (!player.switchState(stateIdOrName)) {
      const skeleton = this.skeletonFor(stateIdOrName);
      if (skeleton === undefined) return false;
      player.load(skeleton);
      return player.switchState(stateIdOrName);
    }
    return true;
  }

  sendSignal(target: TargetApi, name: string): boolean {
    const entry = this.players.get(target.id);
    if (entry === undefined) return false;
    return entry.player.sendSignal(name);
  }

  isPlaying(target: TargetApi): boolean {
    return this.players.get(target.id)?.player.playing ?? false;
  }

  currentStateName(target: TargetApi): string {
    return this.players.get(target.id)?.player.stateName ?? '';
  }

  /** 每帧驱动全部播放器（与 vm.step 同循环调用）并清理已删目标 */
  tick(dtMs: number): void {
    for (const [id, entry] of [...this.players]) {
      if (!entry.target.exists) {
        this.players.delete(id);
        continue;
      }
      entry.player.tick(dtMs);
    }
  }

  /** 停止全部播放（宿主停止运行时调用） */
  stopAll(): void {
    for (const { player } of this.players.values()) player.stop();
  }

  // ---------- v2 蒙皮位姿（part provider 消费） ----------

  /** 服务载入骨架中第一个 bindings 含该节点的骨架（未绑为 null；绑定编辑后需重 loadDoc） */
  boundSkeletonOf(nodeId: string): SkeletonData | null {
    const skeleton = this.skeletons.find((sk) => (sk.bindings ?? []).some((b) => b.nodeId === nodeId));
    return skeleton ?? null;
  }

  /**
   * 该对象的蒙皮位姿表（boneId → 骨世界位姿）：
   * - 未绑定骨架 → null（对象走默认渲染）；
   * - 播放中 → 实时混合位姿（播放过但已停时保持末帧，与 v1 对象级行为一致），
   *   骨集与绑定骨架不一致（骨架被改版）时回退默认；
   * - 从未播放 → 静态骨架默认位姿（静止也要能显示部件）。
   */
  partPoseOf(nodeId: string): Map<string, BonePose> | null {
    const skeleton = this.boundSkeletonOf(nodeId);
    if (skeleton === null) return null;
    for (const { player, target } of this.players.values()) {
      if ((target.nodeId ?? target.id) !== nodeId) continue;
      const live = this.livePoseMapOf(player, skeleton);
      if (live !== null) return live;
    }
    return defaultPoseMapOf(skeleton);
  }

  /**
   * part provider 用：优先取该 target 自身播放器的位姿（克隆各自姿态），
   * 无则回退 partPoseOf 的节点级位姿；语义与 partPoseOf 一致。
   */
  skinningPoseOf(target: TargetApi | null, nodeId: string): Map<string, BonePose> | null {
    const skeleton = this.boundSkeletonOf(nodeId);
    if (skeleton === null) return null;
    if (target !== null) {
      const entry = this.players.get(target.id);
      if (entry !== undefined && entry.target === target) {
        const live = this.livePoseMapOf(entry.player, skeleton);
        if (live !== null) return live;
      }
    }
    return this.partPoseOf(nodeId);
  }

  /** 播放器实时位姿 → 位姿表；未播出过 / 骨集不匹配绑定骨架时返回 null。 */
  private livePoseMapOf(player: AnimationPlayer, skeleton: SkeletonData): Map<string, BonePose> | null {
    const poses = player.currentPose();
    if (poses === null) return null;
    const ids = new Set(skeleton.bones.map((b) => b.id));
    if (poses.length !== ids.size || poses.some((p) => !ids.has(p.boneId))) return null;
    return new Map(poses.map((p) => [p.boneId, p]));
  }

  /** 释放：解绑全部目标；摘除蒙皮位姿源登记 */
  dispose(): void {
    for (const { player } of this.players.values()) player.unbind();
    this.players.clear();
    if (getSkinningService() === this) setSkinningService(null);
  }
}
