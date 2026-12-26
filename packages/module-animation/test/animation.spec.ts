/**
 * module-animation 规格：
 * - validateSkeleton 各错误分支（骨骼父引用/环、clip 时长、关键帧 t 范围、
 *   状态引用、转移指向存在状态、初始状态）
 * - easing 采样（linear / 二次 / spring 端点与过冲）
 * - poseAt 层级复合（世界变换数值断言：平移、旋转、缩放复合）
 * - 状态机：sendSignal 消息切换、crossfade 权重推进、'完成' 转移、变量条件
 * - AnimationPlayer.tick 驱动目标（对象级变换 + anim:bone:* effects 桥）
 * - blocks 注册后 resolveOpcode 存在 + 服务缺失 no-op + 服务注入后的行为
 */
import { describe, expect, it, vi } from 'vitest';
import { RegistryHub } from '@failfish-studio/core';
import type { BlockContext, Block, Script, TargetApi, VMFacade, Value } from '@failfish-studio/core';
import {
  ANIMATION_BLOCKS,
  AnimationPlayer,
  AnimationService,
  applyEasing,
  blendPose,
  boneEffectKey,
  createDefaultSkeleton,
  dispose,
  poseAt,
  register,
  sampleTrack,
  validateSkeleton,
} from '../src';
import type { AnimationClip, BoneKeyframe, SkeletonData, SkeletonBone } from '../src';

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

const mockVm = (): VMFacade => ({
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

/** 构造积木执行上下文（可注入自定义 VM 门面与服务） */
function blockCtx(
  target: TargetApi,
  fields: Record<string, string> = {},
  args: Record<string, Value> = {},
  vm: VMFacade = mockVm(),
  opcode = 'ff.animation.play',
): BlockContext {
  const block: Block = { id: 'b1', opcode, inputs: {}, fields, literals: {}, branches: [], next: null };
  const script: Script = { id: 's1', x: 0, y: 0, top: 'b1', blocks: { b1: block } };
  return { vm, target, args, block, script, runBranch: () => (function* () {})() } as unknown as BlockContext;
}

// ---------- 骨架替身 ----------

const bone = (
  id: string,
  parentId: string | null,
  x = 0,
  y = 0,
  rotation = 0,
  length = 40,
): SkeletonBone => ({ id, name: id, parentId, x, y, rotation, length });

const key = (t: number, easing: BoneKeyframe['easing'] = 'linear', extra: Partial<BoneKeyframe> = {}): BoneKeyframe => ({
  t,
  easing,
  ...extra,
});

function makeSkeleton(): SkeletonData {
  const wave: AnimationClip = {
    id: 'clip-wave',
    name: '挥手',
    durationMs: 1000,
    loop: false,
    tracks: [{ boneId: 'arm', keys: [key(0, 'easeInOut', { rotation: 0 }), key(1000, 'easeInOut', { rotation: 90 })] }],
  };
  const idle: AnimationClip = {
    id: 'clip-idle',
    name: '待机',
    durationMs: 500,
    loop: true,
    tracks: [{ boneId: 'arm', keys: [key(0, 'linear', { x: 0 }), key(500, 'linear', { x: 20 })] }],
  };
  return {
    bones: [bone('root', null, 0, 0, 0, 60), bone('arm', 'root', 10, 20, 45, 50)],
    clips: [wave, idle],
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
    expect(validateSkeleton('x')).toEqual(['动画数据必须是对象']);
    expect(validateSkeleton({ bones: 'x', clips: [], states: [] })).toEqual(['bones 必须是数组']);
    expect(validateSkeleton({ bones: [], clips: [], states: [] })).toEqual([]);
  });

  it('骨骼父引用缺失与父链成环', () => {
    const missing = makeSkeleton();
    missing.bones[1]!.parentId = 'nope';
    expect(validateSkeleton(missing).some((e) => e.includes('父骨骼不存在'))).toBe(true);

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
    const over = makeSkeleton();
    over.clips[0]!.tracks[0]!.keys[1]!.t = 1500;
    expect(validateSkeleton(over).some((e) => e.includes('超出范围'))).toBe(true);
    const under = makeSkeleton();
    under.clips[0]!.tracks[0]!.keys[0]!.t = -1;
    expect(validateSkeleton(under).some((e) => e.includes('超出范围'))).toBe(true);
  });

  it('轨道引用不存在的骨骼 / 缓动非法', () => {
    const data = makeSkeleton();
    data.clips[0]!.tracks.push({ boneId: 'nope', keys: [] });
    expect(validateSkeleton(data).some((e) => e.includes('不存在的骨骼'))).toBe(true);
    const bad = makeSkeleton();
    bad.clips[0]!.tracks[0]!.keys[0]!.easing = 'bounce' as BoneKeyframe['easing'];
    expect(validateSkeleton(bad).some((e) => e.includes('缓动非法'))).toBe(true);
  });

  it('状态引用不存在的片段', () => {
    const data = makeSkeleton();
    data.states[0]!.clipId = 'nope';
    expect(validateSkeleton(data).some((e) => e.includes('不存在的片段'))).toBe(true);
  });

  it('转移指向不存在的状态；指向后声明的状态合法（引用闭环）', () => {
    const data = makeSkeleton();
    data.states[0]!.transitions.push({ toStateId: 'nope', when: '完成' });
    expect(validateSkeleton(data).some((e) => e.includes('转移指向不存在的状态'))).toBe(true);

    const ok = makeSkeleton();
    ok.states.push({ id: 'st-late', name: '晚来', clipId: 'clip-idle', speed: 1, transitions: [] });
    ok.states[0]!.transitions.push({ toStateId: 'st-late', when: '完成' });
    expect(validateSkeleton(ok)).toEqual([]);
  });

  it('初始状态必须存在；重复骨骼名', () => {
    const data = makeSkeleton();
    data.initialStateId = 'nope';
    expect(validateSkeleton(data).some((e) => e.includes('初始状态不存在'))).toBe(true);
    const dup = makeSkeleton();
    dup.bones.push(bone('root', null));
    expect(validateSkeleton(dup).some((e) => e.includes('骨骼名重复'))).toBe(true);
  });
});

// ---------- easing ----------

describe('easing', () => {
  it('端点：全部缓动 f(0)=0、f(1)=1', () => {
    for (const name of ['linear', 'easeIn', 'easeOut', 'easeInOut', 'spring'] as const) {
      expect(applyEasing(name, 0)).toBe(0);
      expect(applyEasing(name, 1)).toBe(1);
    }
  });

  it('linear 与二次缓动中点值', () => {
    expect(applyEasing('linear', 0.5)).toBe(0.5);
    expect(applyEasing('easeIn', 0.5)).toBe(0.25);
    expect(applyEasing('easeOut', 0.5)).toBeCloseTo(0.75, 9);
    expect(applyEasing('easeInOut', 0.25)).toBeCloseTo(0.125, 9);
  });

  it('spring 按衰减振荡（中途过冲、后期收敛）', () => {
    expect(applyEasing('spring', 0.2)).toBeGreaterThan(1); // 过冲
    expect(Math.abs(applyEasing('spring', 0.9) - 1)).toBeLessThan(0.05); // 收敛
  });

  it('sampleTrack：首尾夹取 + 目标帧缓动插值', () => {
    const keys = [key(0, 'linear', { rotation: 0 }), key(1000, 'easeIn', { rotation: 90 })];
    expect(sampleTrack(keys, -50).rotation).toBe(0); // 首帧夹取
    expect(sampleTrack(keys, 2000).rotation).toBe(90); // 末帧夹取
    // easeIn（二次）中点进度 0.25 → rotation 22.5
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
  it('根骨世界变换 = 局部变换；无轨道骨骼取静态默认', () => {
    const skeleton = makeSkeleton();
    const poses = poseAt(skeleton, skeleton.clips[0]!, 0);
    const root = poses.find((p) => p.boneId === 'root')!;
    expect(root.worldX).toBe(0);
    expect(root.worldY).toBe(0);
    expect(root.worldRotation).toBe(0);
    const arm = poses.find((p) => p.boneId === 'arm')!;
    expect(arm.worldX).toBeCloseTo(10, 6);
    expect(arm.worldY).toBeCloseTo(20, 6);
  });

  it('子骨复合：父级旋转带动子骨位置', () => {
    // arm 局部 (10, 20)，root 旋转 90°：世界位置 = (cos90·10 − sin90·20, sin90·10 + cos90·20) = (−20, 10)
    const skeleton = makeSkeleton();
    skeleton.bones[0]!.rotation = 90;
    const arm = poseAt(skeleton, skeleton.clips[0]!, 0).find((p) => p.boneId === 'arm')!;
    expect(arm.worldX).toBeCloseTo(-20, 6);
    expect(arm.worldY).toBeCloseTo(10, 6);
    expect(arm.worldRotation).toBeCloseTo(135, 6); // 父 90 + 自身 45
  });

  it('缩放复合：父级 scale 乘到子骨偏移', () => {
    const skeleton = makeSkeleton();
    skeleton.clips[0]!.tracks.push({ boneId: 'root', keys: [key(0, 'linear', { scaleX: 2, scaleY: 2 })] });
    const arm = poseAt(skeleton, skeleton.clips[0]!, 0).find((p) => p.boneId === 'arm')!;
    expect(arm.worldX).toBeCloseTo(20, 6); // 10 × 2
    expect(arm.worldY).toBeCloseTo(40, 6); // 20 × 2
    expect(arm.worldScaleX).toBe(2);
    expect(arm.worldScaleY).toBe(2);
  });

  it('关键帧偏移叠加静态骨架默认（旋转）', () => {
    const skeleton = makeSkeleton();
    // t=1000 时 arm rotation 偏移 90 → 局部 45 + 90 = 135
    const arm = poseAt(skeleton, skeleton.clips[0]!, 1000).find((p) => p.boneId === 'arm')!;
    expect(arm.rotation).toBeCloseTo(135, 6);
    expect(arm.worldRotation).toBeCloseTo(135, 6);
  });

  it('blendPose 逐字段 lerp（世界字段）', () => {
    const skeleton = makeSkeleton();
    const a = poseAt(skeleton, skeleton.clips[1]!, 0); // arm x 偏移 0 → 世界 x 10
    const b = poseAt(skeleton, skeleton.clips[1]!, 500); // arm x 偏移 20 → 世界 x 30
    const blended = blendPose(a, b, 0.5);
    const arm = blended.find((p) => p.boneId === 'arm')!;
    expect(arm.worldX).toBeCloseTo(20, 6); // (10 + 30) / 2
    expect(arm.worldY).toBeCloseTo(20, 6);
    expect(arm.worldRotation).toBeCloseTo(45, 6); // 两端一致 → lerp 不变
  });
});

// ---------- AnimationPlayer：状态机与 crossfade ----------

describe('AnimationPlayer 状态机', () => {
  it('sendSignal 匹配 消息:xxx 切换状态；未播放时信号不生效', () => {
    const player = new AnimationPlayer();
    player.load(makeSkeleton());
    expect(player.stateName).toBe('待机');
    expect(player.playing).toBe(false);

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

  it('crossfade 150ms：权重 0 → 0.5 → 结束', () => {
    const player = new AnimationPlayer({ crossfadeMs: 150 });
    player.load(makeSkeleton());
    const target = new MockTarget('obj');
    player.bind(target);
    player.switchState('待机');
    player.sendSignal('挥手'); // idle(x 0→20/500ms) → wave(rotation 0→90/1000ms)

    player.tick(0);
    expect(player.crossfadeWeight()).toBeCloseTo(0, 6);

    player.tick(75);
    expect(player.crossfadeWeight()).toBeCloseTo(0.5, 6);
    // idle t=75：arm 局部 x=10+3=13；wave t=75：rotation 偏移 = 90·easeInOut(0.075) = 90·2·0.075² = 1.0125
    // 混合 w=0.5 → arm.worldRotation = 45 + 0.5 · 1.0125 = 45.50625
    const arm = player.currentPose()?.find((p) => p.boneId === 'arm');
    expect(arm?.worldRotation).toBeCloseTo(45.50625, 4);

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
    expect(player.elapsedMs).toBeCloseTo(600, 6);

    player.tick(400); // 到达末尾 → 完成 → 回到 待机（继续播放）
    expect(player.stateName).toBe('待机');
    expect(player.playing).toBe(true);
    expect(player.completedCount).toBe(1);
  });

  it('变量条件转移（setVarProbe 注入读取器）', () => {
    const player = new AnimationPlayer();
    player.load(makeSkeleton());
    let speed = 5;
    player.setVarProbe((name) => (name === '速度' ? speed : undefined));
    player.switchState('快跑');
    player.tick(16);
    expect(player.stateName).toBe('待机'); // 变量:速度>3 成立 → 切走

    speed = 1;
    player.switchState('快跑');
    player.tick(16);
    expect(player.stateName).toBe('快跑'); // 不成立 → 保持
  });

  it('对象级驱动 + anim:bone:* effects 桥', () => {
    const player = new AnimationPlayer();
    const skeleton = makeSkeleton();
    // root 骨道：x 0→100 / 500ms
    skeleton.clips[1]!.tracks.push({ boneId: 'root', keys: [key(0, 'linear', { x: 0 }), key(500, 'linear', { x: 100 })] });
    const target = new MockTarget('obj');
    player.load(skeleton);
    player.bind(target);
    player.switchState('待机');
    player.tick(250); // t=250：root x 偏移 50；arm x 偏移 10

    expect(target.x).toBeCloseTo(50, 4); // 根骨世界 x → target.x
    expect(target.y).toBe(0);
    expect(target.scaleX).toBe(1);
    // arm 局部 (10+10, 20)，根 (50,0,rot0) → 世界 (70, 20)
    expect(target.effects[boneEffectKey('arm', 'x')]).toBeCloseTo(70, 4);
    expect(target.effects[boneEffectKey('arm', 'y')]).toBeCloseTo(20, 4);
    expect(target.effects[boneEffectKey('root', 'x')]).toBeCloseTo(50, 4);
  });

  it('直放片段播完即停（保持末帧）；stop 后 no-op', () => {
    const player = new AnimationPlayer();
    player.load(makeSkeleton());
    const target = new MockTarget('obj');
    player.bind(target);
    expect(player.play('挥手')).toBe(true);
    player.tick(2000);
    expect(player.playing).toBe(false);
    expect(player.currentStateId).toBeNull();
    const arm = player.currentPose()?.find((p) => p.boneId === 'arm');
    expect(arm?.rotation).toBeCloseTo(135, 4); // 45 + 90 末帧

    player.stop();
    player.tick(100);
    expect(player.playing).toBe(false);
  });
});

// ---------- AnimationService ----------

describe('AnimationService', () => {
  it('playAndWait 完成谓词（一轮播完即 true）', () => {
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

  it('tick 驱动与已删目标清理', () => {
    const svc = new AnimationService();
    svc.setSkeletons([makeSkeleton()]);
    const target = new MockTarget('obj');
    svc.play(target, '待机');
    svc.tick(100);
    expect(svc.isPlaying(target)).toBe(true);
    target.exists = false;
    svc.tick(16); // 清理已删目标
    expect(svc.isPlaying(target)).toBe(false);
    expect(svc.currentStateName(target)).toBe('');
  });

  it('setVarProbe 透传到播放器（变量条件转移生效）', () => {
    const svc = new AnimationService();
    svc.setSkeletons([makeSkeleton()]);
    svc.setVarProbe(() => 10);
    const target = new MockTarget('obj');
    svc.play(target, '待机');
    svc.switchState(target, '快跑');
    svc.tick(16);
    expect(svc.currentStateName(target)).toBe('待机'); // 速度=10 > 3 → 切回待机
  });
});

// ---------- blocks 注册与运行 ----------

describe('blocks', () => {
  it('register 后 resolveOpcode 存在，dispose 幂等撤销', () => {
    const hub = new RegistryHub();
    register({ hub });
    expect(hub.blockClasses.classExists('ff.animation')).toBe(true);
    expect(hub.blockClasses.resolveOpcode('ff.animation.play')?.def.spec).toContain('播放动画');
    expect(hub.blockClasses.resolveOpcode('ff.animation.playAndWait')?.def.spec).toContain('并等待');
    for (const opcode of ['ff.animation.stop', 'ff.animation.switchState', 'ff.animation.signal', 'ff.animation.playing', 'ff.animation.state']) {
      expect(hub.blockClasses.resolveOpcode(opcode)).toBeDefined();
    }
    expect(hub.modules.getContributions('panel').some((p) => p.component === 'edit.animation')).toBe(true);
    expect(hub.modules.state('module-animation')).toBe('loaded');

    dispose();
    expect(hub.blockClasses.classExists('ff.animation')).toBe(false);
    expect(hub.blockClasses.resolveOpcode('ff.animation.play')).toBeUndefined();
    expect(hub.modules.getContributions('panel').some((p) => p.component === 'edit.animation')).toBe(false);
    expect(() => dispose()).not.toThrow(); // 幂等
  });

  it('重复 register 视为热重载（不抛 class id 冲突）', () => {
    const hub = new RegistryHub();
    register({ hub });
    expect(() => register({ hub })).not.toThrow();
    expect(hub.blockClasses.classExists('ff.animation')).toBe(true);
    dispose();
  });

  it('服务缺失时 warn 一次并安全 no-op（不抛异常）', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const target = new MockTarget('obj');
      for (const block of ANIMATION_BLOCKS.blocks) {
        const ctx = blockCtx(target, { CLIP: '挥手', STATE: '待机' }, { NAME: '挥手' }, mockVm(), block.opcode);
        if (block.run !== undefined) {
          const result = block.run(ctx);
          if (result !== undefined && typeof (result as Iterator<unknown>).next === 'function') {
            void (result as Generator<void, void, unknown>).next();
          }
        }
        if (block.evaluate !== undefined) void block.evaluate(ctx);
      }
      expect(target.x).toBe(0);
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });

  it('服务注入后：播放并等待 / 切换状态 / 信号 / 报告器 / 停止', () => {
    const hub = new RegistryHub();
    register({ hub });
    const svc = new AnimationService();
    svc.setSkeletons([makeSkeleton()]);
    const vm = { ...mockVm(), getService: (k: string): unknown => (k === 'animation' ? svc : undefined) } as VMFacade;
    const target = new MockTarget('obj');
    const find = (opcode: string) => ANIMATION_BLOCKS.blocks.find((b) => b.opcode === opcode)!;

    // 播放并等待：生成器每帧让步，tick 10×100ms 后挥手（1000ms）播完
    const waitCtx = blockCtx(target, { CLIP: '挥手' }, {}, vm, 'ff.animation.playAndWait');
    const iter = find('ff.animation.playAndWait').run!(waitCtx) as Generator<void, void, unknown>;
    iter.next();
    let steps = 0;
    for (;;) {
      steps += 1;
      const r = iter.next();
      if (r.done === true) break;
      svc.tick(100);
      if (steps > 50) throw new Error('播放并等待未在预期帧数内完成');
    }
    expect(steps).toBeLessThan(50);
    expect(svc.isPlaying(target)).toBe(false);

    // 切换状态 / 信号 / 停止 / 报告器
    svc.switchState(target, '待机');
    expect(svc.currentStateName(target)).toBe('待机');
    svc.sendSignal(target, '挥手');
    expect(svc.currentStateName(target)).toBe('挥手');

    expect(find('ff.animation.playing').evaluate!(blockCtx(target, {}, {}, vm))).toBe(true);
    expect(find('ff.animation.state').evaluate!(blockCtx(target, {}, {}, vm))).toBe('挥手');
    find('ff.animation.signal').run!(blockCtx(target, {}, { NAME: '挥手' }, vm));
    expect(svc.currentStateName(target)).toBe('挥手'); // 挥手状态无 消息:挥手 转移 → 保持

    find('ff.animation.stop').run!(blockCtx(target, {}, {}, vm));
    expect(svc.isPlaying(target)).toBe(false);
    dispose();
  });
});
