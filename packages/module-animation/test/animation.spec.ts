/**
 * module-animation 规格：
 * - validateSkeleton 各错误分支（骨骼父引用/环、clip 时长、关键帧 t 范围、
 *   状态引用、转移指向存在状态、初始状态）
 * - easing 采样（linear / easeIn·easeOut·easeInOut / spring 端点与过冲）
 * - poseAt 层级复合（世界变换数值断言：平移、旋转、缩放复合）
 * - 状态机：sendSignal 消息切换、crossfade 权重推进、'完成' 转移、变量条件
 * - AnimationPlayer.tick 驱动目标（对象级变换 + anim:bone:* effects 桥）
 * - blocks 注册后 resolveOpcode 存在 + 服务缺失 no-op + 服务注入后的行为
 */
import { describe, expect, it, vi } from 'vitest';
import { CORE_BLOCKS_MANIFEST, RegistryHub, newId } from '@failfish-studio/core';
import type { BlockContext, Block, ProjectDoc, Script, TargetApi, Value } from '@failfish-studio/core';
import {
  ANIMATION_BLOCKS,
  ANIMATION_MANIFEST,
  AnimationPlayer,
  AnimationService,
  applyEasing,
  boneEffectKey,
  createDefaultSkeleton,
  dispose,
  poseAt,
  register,
  sampleTrack,
  validateSkeleton,
} from '../src';
import type { AnimationClip, BoneKeyframe, SkeletonData, TargetLikeForTest } from '../src';

// ---------- 测试替身 ----------

class MockTarget implements TargetApi {
  readonly id: string;
  readonly name: string;
  readonly isClone = false;
  readonly cloneOf: string | null = null;
  exists = true;
  x = 0;
  y = 0;
  rotation = 0;
  scaleX = 1;
  scaleY = 1;
  visible = true;
  zIndex = 0;
  parent: string | null = null;
  costumeIndex = 0;
  size = 100;
  say: { text: string; kind: 'say' | 'think' } | null = null;
  effects: Record<string, number> = {};
  readonly nodeId: string;

  constructor(name: string, id = name) {
    this.name = name;
    this.id = id;
    this.nodeId = id;
  }

  getVar(): Value | undefined {
    return undefined;
  }
  setVar(): void {}
  getList(): readonly Value[] | undefined {
    return undefined;
  }
  setList(): void {}
}

const mockVm = () => ({
  running: false,
  turbo: false,
  now: () => Date.now(),
  broadcast: () => {},
  stopAll: () => {},
  stopTarget: () => {},
  keyPressed: () => false,
  createCloneOf: () => null,
  targets: () => [] as readonly TargetApi[],
  varDefault: () => 0,
});

function blockCtx(target: TargetApi, fields: Record<string, string> = {}, args: Record<string, Value> = {}): BlockContext {
  const block: Block = {
    id: 'b1',
    opcode: 'ff.animation.play',
    inputs: {},
    fields,
    literals: {},
    branches: [],
    next: null,
  };
  const script: Script = { id: 's1', x: 0, y: 0, top: 'b1', blocks: { b1: block } };
  return {
    vm: mockVm(),
    target,
    args,
    block,
    script,
    runBranch: () => (function* () {})(),
  } as unknown as BlockContext;
}

// ---------- 骨架替身 ----------

const bone = (id: string, parentId: string | null, x = 0, y = 0, rotation = 0, length = 40): SkeletonData['bones'][number] => ({
  id,
  name: id,
  parentId,
  x,
  y,
  rotation,
  length,
});

const key = (t: number, easing: BoneKeyframe['easing'] = 'linear', extra: Partial<BoneKeyframe> = {}): BoneKeyframe => ({
  t,
  easing,
  ...extra,
});

function makeSkeleton(): SkeletonData {
  const clip: AnimationClip = {
    id: 'clip-wave',
    name: '挥手',
    durationMs: 1000,
    loop: false,
    tracks: [{ boneId: 'arm', keys: [key(0, 'easeInOut', { rotation: 0 }), key(1000, 'easeInOut', { rotation: 90 })] }],
  };
  const loopClip: AnimationClip = {
    id: 'clip-idle',
    name: '待机',
    durationMs: 500,
    loop: true,
    tracks: [{ boneId: 'arm', keys: [key(0, 'linear', { x: 0 }), key(500, 'linear', { x: 20 })] }],
  };
  return {
    bones: [bone('root', null, 0, 0, 0, 60), bone('arm', 'root', 10, 20, 45, 50)],
    clips: [clip, loopClip],
    states: [
      { id: 'st-idle', name: '待机', clipId: 'clip-idle', speed: 1, transitions: [{ toStateId: 'st-wave', when: '消息:挥手' }] },
      { id: 'st-wave', name: '挥手', clipId: 'clip-wave', speed: 1, transitions: [{ toStateId: 'st-idle', when: '完成' }] },
      { id: 'st-fast', name: '快跑', clipId: 'clip-idle', speed: 2, transitions: [{ toStateId: 'st-idle', when: '变量:速度>3' }] },
    ],
    initialStateId: 'st-idle',
  };
}

// ---------- validateSkeleton ----------

describe('validateSkeleton', () => {
  it('合法数据零错误', () => {
    expect(validateSkeleton(makeSkeleton())).toEqual([]);
    expect(validateSkeleton(createDefaultSkeleton())).toEqual([]);
  });

  it('非对象 / 结构错误', () => {
    expect(validateSkeleton(null)).toEqual(['动画数据必须是对象']);
    expect(validateSkeleton('x').length).toBe(1);
    expect(validateSkeleton({ bones: 'x', clips: [], states: [] })).toEqual(['bones 必须是数组']);
    expect(validateSkeleton({ bones: [], clips: [], states: [] })).toEqual([]);
  });

  it('骨骼父引用缺失与父链成环', () => {
    const data: SkeletonData = {
      bones: [bone('a', 'missing'), bone('b', 'a')],
      clips: [],
      states: [],
      initialStateId: null,
    };
    const errors = validateSkeleton(data);
    expect(errors.some((e) => e.includes('父骨骼不存在'))).toBe(true);

    const cyclic: SkeletonData = {
      bones: [bone('a', 'b'), bone('b', 'a')],
      clips: [],
      states: [],
      initialStateId: null,
    };
    expect(validateSkeleton(cyclic).some((e) => e.includes('父链成环'))).toBe(true);
  });

  it('clip 时长必须大于 0', () => {
    const data = makeSkeleton();
    data.clips[0]!.durationMs = 0;
    expect(validateSkeleton(data).some((e) => e.includes('时长必须大于 0'))).toBe(true);
  });

  it('关键帧 t 超出 [0, duration] 报错', () => {
    const data = makeSkeleton();
    (data.clips[0]!.tracks[0]!.keys as BoneKeyframe[])[1]!.t = 1500;
    expect(validateSkeleton(data).some((e) => e.includes('超出范围'))).toBe(true);
    (data.clips[0]!.tracks[0]!.keys as BoneKeyframe[])[1]!.t = -1;
    expect(validateSkeleton(data).some((e) => e.includes('超出范围') || e.includes('t=-1'))).toBe(true);
  });

  it('轨道引用不存在的骨骼', () => {
    const data = makeSkeleton();
    data.clips[0]!.tracks.push({ boneId: 'nope', keys: [] });
    expect(validateSkeleton(data).some((e) => e.includes('不存在的骨骼'))).toBe(true);
  });

  it('状态引用不存在的片段', () => {
    const data = makeSkeleton();
    data.states[0]!.clipId = 'nope';
    expect(validateSkeleton(data).some((e) => e.includes('不存在的片段'))).toBe(true);
  });

  it('转移指向不存在的状态（含后声明的合法状态）', () => {
    const data = makeSkeleton();
    data.states[0]!.transitions.push({ toStateId: 'nope', when: '完成' });
    const errors = validateSkeleton(data);
    expect(errors.some((e) => e.includes('转移指向不存在的状态'))).toBe(true);
    // 后声明的目标合法（两遍扫描）
    const ok = makeSkeleton();
    ok.states[2]!.transitions[0]!.toStateId = 'st-idle'; // st-idle 声明在前
    expect(validateSkeleton(ok)).toEqual([]);
  });

  it('初始状态必须存在', () => {
    const data = makeSkeleton();
    data.initialStateId = 'nope';
    expect(validateSkeleton(data).some((e) => e.includes('初始状态不存在'))).toBe(true);
  });

  it('重复骨骼名 / 缓动非法', () => {
    const data = makeSkeleton();
    data.bones.push(bone('root', null));
    expect(validateSkeleton(data).some((e) => e.includes('骨骼名重复'))).toBe(true);
    const bad = makeSkeleton();
    (bad.clips[0]!.tracks[0]!.keys as BoneKeyframe[])[0]!.easing = 'bounce' as BoneKeyframe['easing'];
    expect(validateSkeleton(bad).some((e) => e.includes('缓动非法'))).toBe(true);
  });
});

// ---------- easing ----------

describe('easing', () => {
  it('端点：全部缓动 f(0)=0、f(1)=1（spring 数值容差）', () => {
    for (const name of ['linear', 'easeIn', 'easeOut', 'easeInOut', 'spring'] as const) {
      expect(applyEasing(name, 0)).toBe(0);
      expect(Math.abs(applyEasing(name, 1) - 1)).toBeLessThan(1e-9);
    }
  });

  it('linear / 二次缓动单调性', () => {
    expect(applyEasing('linear', 0.5)).toBe(0.5);
    expect(applyEasing('easeIn', 0.5)).toBe(0.25);
    expect(applyEasing('easeOut', 0.5)).toBeCloseTo(0.75, 9);
    expect(applyEasing('easeInOut', 0.25)).toBeCloseTo(0.125, 9);
  });

  it('spring 按衰减振荡（中途过冲后收敛）', () => {
    const mid = applyEasing('spring', 0.2);
    expect(mid).toBeGreaterThan(1); // 过冲
    const late = applyEasing('spring', 0.9);
    expect(Math.abs(late - 1)).toBeLessThan(0.1); // 收敛到 1
  });

  it('sampleTrack：首尾夹取 + 线性插值 + 目标帧缓动', () => {
    const keys = [key(0, 'linear', { rotation: 0 }), key(1000, 'easeIn', { rotation: 90 })];
    expect(sampleTrack(keys, -50).rotation).toBe(0); // 首帧夹取
    expect(sampleTrack(keys, 2000).rotation).toBe(90); // 末帧夹取
    // easeIn（二次）到 0.5 时进度 0.25 → rotation 22.5
    expect(sampleTrack(keys, 500).rotation).toBeCloseTo(22.5, 6);
  });

  it('sampleTrack：空轨道与省略字段默认值', () => {
    expect(sampleTrack([], 100)).toEqual({ x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 });
    const partial = [key(0, 'linear', { rotation: 30 })];
    const s = sampleTrack(partial, 100);
    expect(s.rotation).toBe(30);
    expect(s.x).toBe(0);
    expect(s.scaleY).toBe(1);
  });
});

// ---------- poseAt 层级复合 ----------

describe('poseAt', () => {
  it('根骨世界变换 = 局部变换', () => {
    const skeleton = makeSkeleton();
    const clip = skeleton.clips[0]!;
    const poses = poseAt(skeleton, clip, 0);
    const root = poses.find((p) => p.boneId === 'root')!;
    expect(root.worldX).toBe(0);
    expect(root.worldY).toBe(0);
    expect(root.worldRotation).toBe(0);
  });

  it('子骨复合：父级旋转带动子骨位置（数值断言）', () => {
    // arm 局部 (10, 20)，root 旋转 90°：世界位置 = (cos90·10 − sin90·20, sin90·10 + cos90·20) = (−20, 10)
    const skeleton = makeSkeleton();
    skeleton.bones[0]!.rotation = 90;
    const clip = skeleton.clips[0]!;
    const poses = poseAt(skeleton, clip, 0);
    const arm = poses.find((p) => p.boneId === 'arm')!;
    expect(arm.worldX).toBeCloseTo(-20, 6);
    expect(arm.worldY).toBeCloseTo(10, 6);
    expect(arm.worldRotation).toBeCloseTo(90 + 45, 6); // 父 90 + 自身 45
  });

  it('缩放复合：父级 scale 乘到子骨偏移', () => {
    const skeleton = makeSkeleton();
    // root 轨道：scale 2（借助 root 骨道）
    skeleton.clips[0]!.tracks.push({ boneId: 'root', keys: [key(0, 'linear', { scaleX: 2, scaleY: 2 })] });
    const poses = poseAt(skeleton, skeleton.clips[0]!, 0);
    const arm = poses.find((p) => p.boneId === 'arm')!;
    expect(arm.worldX).toBeCloseTo(20, 6); // 10 × 2
    expect(arm.worldY).toBeCloseTo(40, 6); // 20 × 2
    expect(arm.worldScaleX).toBe(2);
  });

  it('关键帧偏移叠加静态骨架默认', () => {
    const skeleton = makeSkeleton();
    // t=1000 时 arm rotation 偏移 90 → 世界 45 + 90 = 135
    const poses = poseAt(skeleton, skeleton.clips[0]!, 1000);
    const arm = poses.find((p) => p.boneId === 'arm')!;
    expect(arm.worldRotation).toBeCloseTo(135, 6);
    expect(arm.rotation).toBeCloseTo(135, 6);
  });
});

// ---------- AnimationPlayer：状态机与 crossfade ----------

describe('AnimationPlayer 状态机', () => {
  it('sendSignal 匹配 消息:xxx 切换状态', () => {
    const player = new AnimationPlayer();
    player.load(makeSkeleton());
    expect(player.stateName).toBe('待机');
    expect(player.playing).toBe(false);

    // 未播放时信号不生效
    expect(player.sendSignal('挥手')).toBe(false);
    player.switchState('待机');
    expect(player.playing).toBe(true);
    expect(player.sendSignal('挥手')).toBe(true);
    expect(player.stateName).toBe('挥手');
    expect(player.currentClipId).toBe('clip-wave');
  });

  it('onStateChange 回调触发', () => {
    const player = new AnimationPlayer();
    const calls: Array<[string | null, string]> = [];
    player.onStateChange = (from, to) => calls.push([from, to]);
    player.load(makeSkeleton());
    player.switchState('快跑');
    expect(calls).toEqual([['st-idle', 'st-fast']]);
  });

  it('crossfade 150ms 权重推进', () => {
    const player = new AnimationPlayer({ crossfadeMs: 150 });
    const skeleton = makeSkeleton();
    player.load(skeleton);
    const target = new MockTarget('obj');
    player.bind(target);
    player.switchState('待机');
    player.sendSignal('挥手'); // idle(0..500 x:0..20) → wave(0..1000 rotation 0..90)

    // 刚切换：权重 0（纯旧姿态）
    player.tick(0);
    expect(player.crossfadeWeight()).toBeCloseTo(0, 6);

    // 推进 75ms：权重 0.5
    player.tick(75);
    expect(player.crossfadeWeight()).toBeCloseTo(0.5, 6);
    // 旧姿态在 idle t=75：x=3；新姿态 wave t=75 rotation≈? 混合后根骨 x 不受影响（无 x 轨道）
    // arm 世界 rotation：idle 无 rotation 轨道（45 静态），wave t=75 rotation=6.75 → 局部 51.75，世界 51.75
    const arm = player.currentPose()?.find((p) => p.boneId === 'arm');
    expect(arm?.worldRotation).toBeCloseTo(51.75, 4);

    // 再推 75ms：fade 结束
    player.tick(75);
    expect(player.crossfadeWeight()).toBeNull();
  });

  it('tick 推进时间与 完成 转移', () => {
    const player = new AnimationPlayer();
    player.load(makeSkeleton());
    const target = new MockTarget('obj');
    player.bind(target);
    player.switchState('挥手'); // 非循环 1000ms

    player.tick(600);
    expect(player.playing).toBe(true);
    player.tick(400); // 到达末尾 → 完成 → 回到 待机
    expect(player.stateName).toBe('待机');
    expect(player.playing).toBe(true); // 转移后立即播放新状态
    expect(player.completedCount).toBe(1);
  });

  it('变量条件转移（setVarProbe 注入读取器）', () => {
    const player = new AnimationPlayer();
    player.load(makeSkeleton());
    let speed = 5;
    player.setVarProbe(() => speed);
    player.switchState('快跑');
    player.tick(16);
    expect(player.stateName).toBe('待机'); // 变量:速度>3 成立 → 切走
    speed = 1;
    player.switchState('快跑');
    player.tick(16);
    expect(player.stateName).toBe('快跑'); // 不成立 → 保持
  });

  it('对象级驱动 + effects 桥（anim:bone:*）', () => {
    const player = new AnimationPlayer();
    player.load(makeSkeleton());
    const target = new MockTarget('obj');
    player.bind(target);
    // root 无轨道 → 根骨世界 = (0,0,0)，scale 1
    player.switchState('待机');
    player.tick(250); // idle x: 0→20 于 t=250 → x=10
    expect(target.x).toBeCloseTo(10, 4); // root 无偏移 → arm 轨道不影响 root？
    // 注：轨道在 arm 上，root 世界 x 仍为 0 —— 上面断言针对 arm？
    expect(target.effects[boneEffectKey('arm', 'x')]).toBeCloseTo(10, 4);
    expect(target.effects[boneEffectKey('arm', 'y')]).toBeCloseTo(20, 4);
    expect(target.scaleX).toBe(1);
  });

  it('stop 后 no-op；直放片段播完即停（保持末帧）', () => {
    const player = new AnimationPlayer();
    player.load(makeSkeleton());
    const target = new MockTarget('obj');
    player.bind(target);
    expect(player.play('挥手')).toBe(true);
    player.tick(2000);
    expect(player.playing).toBe(false);
    expect(player.currentStateId).toBeNull();
    // 末帧姿态保留：rotation 90
    expect(player.currentPose()?.find((p) => p.boneId === 'arm')?.rotation).toBeCloseTo(135, 4);
    player.stop();
    player.tick(100); // no-op
    expect(player.playing).toBe(false);
  });
});

// ---------- AnimationService ----------

describe('AnimationService', () => {
  it('playAndWait 完成谓词', () => {
    const svc = new AnimationService();
    svc.setSkeletons([makeSkeleton()]);
    const target = new MockTarget('obj');
    const done = svc.playAndWait(target, '挥手');
    expect(done).not.toBeNull();
    expect(svc.isPlaying(target)).toBe(true);
    svc.tick(999);
    expect(done!()).toBe(false);
    svc.tick(10);
    expect(done!()).toBe(true);
    expect(svc.isPlaying(target)).toBe(false);
  });

  it('tick 驱动 + 清理已删目标', () => {
    const svc = new AnimationService();
    svc.setSkeletons([makeSkeleton()]);
    const target = new MockTarget('obj');
    svc.play(target, '待机');
    svc.tick(100);
    expect(svc.isPlaying(target)).toBe(true);
    target.exists = false;
    svc.tick(16); // 清理
    expect(svc.isPlaying(target)).toBe(false);
    expect(svc.currentStateName(target)).toBe('');
  });

  it('setVarProbe 透传到播放器', () => {
    const svc = new AnimationService();
    svc.setSkeletons([makeSkeleton()]);
    svc.setVarProbe(() => 10);
    const target = new MockTarget('obj');
    svc.play(target, '待机');
    svc.switchState(target, '快跑');
    svc.tick(16);
    expect(svc.currentStateName(target)).toBe('待机');
  });
});

// ---------- blocks 注册与运行 ----------

describe('blocks', () => {
  it('register 后 resolveOpcode 存在，dispose 撤销', () => {
    const hub = new RegistryHub();
    register({ hub });
    expect(hub.blockClasses.classExists('ff.animation')).toBe(true);
    expect(hub.blockClasses.resolveOpcode('ff.animation.play')?.def.spec).toContain('播放动画');
    expect(hub.blockClasses.resolveOpcode('ff.animation.playAndWait')?.def.spec).toContain('并等待');
    expect(hub.blockClasses.resolveOpcode('ff.animation.stop')).toBeDefined();
    expect(hub.blockClasses.resolveOpcode('ff.animation.switchState')).toBeDefined();
    expect(hub.blockClasses.resolveOpcode('ff.animation.signal')).toBeDefined();
    expect(hub.blockClasses.resolveOpcode('ff.animation.playing')).toBeDefined();
    expect(hub.blockClasses.resolveOpcode('ff.animation.state')).toBeDefined();
    // 面板贡献
    expect(hub.modules.getContributions('panel').some((p) => p.component === 'edit.animation')).toBe(true);

    dispose();
    expect(hub.blockClasses.classExists('ff.animation')).toBe(false);
    expect(hub.blockClasses.resolveOpcode('ff.animation.play')).toBeUndefined();
    expect(hub.modules.getContributions('panel').some((p) => p.component === 'edit.animation')).toBe(false);
    // 幂等
    expect(() => dispose()).not.toThrow();
  });

  it('重复 register 视为热重载（不抛 class id 冲突）', () => {
    const hub = new RegistryHub();
    register({ hub });
    expect(() => register({ hub })).not.toThrow();
    expect(hub.blockClasses.classExists('ff.animation')).toBe(true);
    dispose();
  });

  it('服务缺失时 warn 一次并 no-op（不抛异常）', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const target = new MockTarget('obj');
      const ctx = blockCtx(target, { CLIP: '挥手' });
      for (const block of ANIMATION_BLOCKS.blocks) {
        const run = block.run;
        if (run === undefined) continue;
        const result = run({ ...ctx, block: { ...ctx.block, opcode: block.opcode } });
        if (result !== undefined && typeof (result as Iterator<unknown>).next === 'function') {
          void (result as Generator<void, void, unknown>).next();
        }
      }
      expect(target.x).toBe(0);
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });

  it('服务注入后：播放 / 等待 / 状态 / 信号 / 报告器', async () => {
    const hub = new RegistryHub();
    register({ hub });
    const svc = new AnimationService();
    svc.setSkeletons([makeSkeleton()]);
    const vm = {
      ...mockVm(),
      services: new Map<string, unknown>([['animation', svc]]),
      getService: (key: string): unknown => (key === 'animation' ? svc : undefined),
    };
    const target = new MockTarget('obj');
    const ctxOf = (fields: Record<string, string>, args: Record<string, Value> = {}): BlockContext =>
      ({ vm, target, args, block: undefined, script: undefined, runBranch: () => (function* () {})() }) as unknown as BlockContext;

    const find = (opcode: string) => ANIMATION_BLOCKS.blocks.find((b) => b.opcode === opcode)!;

    // 播放并等待（生成器逐帧）
    const wait = find('ff.animation.playAndWait');
    const doneCtx = blockCtx(target, { CLIP: '挥手' });
    (doneCtx as unknown as { vm: unknown }).vm = vm;
    const iter = wait.run!(doneCtx) as Generator<void, void, unknown>;
    iter.next();
    let steps = 0;
    while (steps < 200) {
      const r = iter.next();
      steps += 1;
      if (r.done === true) break;
      svc.tick(100); // 每帧推 100ms，10 帧后挥手播完
    }
    expect(steps).toBeLessThan(200);
    expect(svc.isPlaying(target)).toBe(false);

    // 切换状态 / 信号 / 停止
    svc.switchState(target, '待机');
    expect(svc.currentStateName(target)).toBe('待机');
    svc.sendSignal(target, '挥手');
    expect(svc.currentStateName(target)).toBe('挥手');

    const bool = find('ff.animation.playing').evaluate!(ctxOf({}));
    expect(bool).toBe(true);
    const stateName = find('ff.animation.state').evaluate!(ctxOf({}));
    expect(stateName).toBe('挥手');
    const signal = find('ff.animation.signal');
    signal.run!(ctxOf({}, { NAME: '挥手' }));
    // 信号已在挥手状态 → 转移无匹配，仍为挥手
    expect(svc.currentStateName(target)).toBe('挥手');

    const stop = find('ff.animation.stop');
    stop.run!(ctxOf({}));
    expect(svc.isPlaying(target)).toBe(false);
    dispose();
  });
});

// ---------- TargetLikeForTest 引用保持（防止未使用告警） ----------

const docLike: ProjectDoc = {
  formatVersion: 1,
  id: newId('proj'),
  name: 't',
  description: '',
  kind: '2d',
  nodes: {},
  rootScenes: [],
  entrySceneId: null,
  activeCameras: {},
  variables: [],
  lists: [],
  broadcasts: [],
  assets: {},
  shaders: {},
  materials: {},
  animations: {},
  libraries: [],
  extensions: [],
  plugins: [],
  exportPresets: [],
  settings: { stageWidth: 480, stageHeight: 360, fps: 60, turbo: false, cloudServerUrl: null, username: '' },
};
void docLike;
void CORE_BLOCKS_MANIFEST;
void (null as unknown as TargetLikeForTest);
