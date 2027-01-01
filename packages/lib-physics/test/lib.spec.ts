/**
 * lib-physics 规格：注册 / effects 读写 / 纯积分数学（重力·摩擦·反弹·边界）/
 * 落地与碰撞谓词 / 等待生成器 / 宿主 tick 模拟（证明逐帧积分生效）。
 * 测试替身实现 TargetApi 与 VMFacade（含服务定位器与舞台尺寸扩展）。
 */
import { describe, expect, it } from 'vitest';
import { RegistryHub, CORE_BLOCKS_MANIFEST, CORE_BLOCK_CLASSES } from '@failfish-studio/core';
import type {
  BlockContext,
  BlockDefinition,
  TargetApi,
  VMFacade,
  Value,
} from '@failfish-studio/core';
import {
  DEFAULT_GRAVITY,
  GROUNDED_EPSILON,
  PhysicsService,
  PHYSICS_SERVICE_KEY,
  PHYS_EFFECT_KEYS,
  isAtFloor,
  stepPhysics,
} from '../src';
import { LIB_CLASSES, LIB_MANIFEST, registerLibrary } from '../src';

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
  private readonly vars = new Map<string, Value>();
  private readonly lists = new Map<string, Value[]>();

  constructor(name: string, id = name) {
    this.name = name;
    this.id = id;
    this.nodeId = id;
  }

  getVar(id: string): Value | undefined {
    return this.vars.get(id);
  }
  setVar(id: string, value: Value): void {
    this.vars.set(id, value);
  }
  getList(id: string): readonly Value[] | undefined {
    return this.lists.get(id);
  }
  setList(id: string, items: Value[]): void {
    this.lists.set(id, items);
  }
  deleteSelf(): void {
    this.exists = false;
  }
}

class MockVM implements VMFacade {
  readonly running = true;
  readonly turbo = false;
  readonly keys = new Set<string>();
  readonly services = new Map<string, unknown>();
  stageWidth = 480;
  stageHeight = 360;
  pointer = false;
  private readonly allTargets: TargetApi[] = [];

  now(): number {
    return 0;
  }
  broadcast(): void {}
  stopAll(): void {}
  stopTarget(): void {}
  keyPressed(key: string): boolean {
    return this.keys.has(key);
  }
  createCloneOf(): TargetApi | null {
    return null;
  }
  targets(): readonly TargetApi[] {
    return this.allTargets;
  }
  varDefault(): Value {
    return 0;
  }
  getService<T>(key: string): T | undefined {
    return this.services.get(key) as T | undefined;
  }
  get pointerDown(): boolean {
    return this.pointer;
  }
  add(target: TargetApi): void {
    this.allTargets.push(target);
  }
}

const EMPTY_BLOCK = {
  id: 'b0',
  opcode: '',
  inputs: {},
  fields: {} as Record<string, string>,
  literals: {},
  branches: [],
  next: null,
};
const EMPTY_SCRIPT = { id: 's0', x: 0, y: 0, top: null, blocks: {} };

function makeCtx(
  vm: MockVM,
  target: TargetApi,
  args: Record<string, Value> = {},
  fields: Record<string, string> = {},
): BlockContext {
  return {
    vm,
    target,
    args,
    block: { ...EMPTY_BLOCK, fields },
    script: EMPTY_SCRIPT,
    runBranch: () => (function* () {})(),
  };
}

function makeHub(): RegistryHub {
  const hub = new RegistryHub();
  hub.registerBuiltinLibrary(CORE_BLOCKS_MANIFEST, CORE_BLOCK_CLASSES);
  registerLibrary(hub);
  return hub;
}

function blockDef(hub: RegistryHub, opcode: string): BlockDefinition {
  const resolved = hub.blockClasses.resolveOpcode(opcode);
  if (!resolved) throw new Error(`积木未注册: ${opcode}`);
  return resolved.def;
}

function runBlock(hub: RegistryHub, opcode: string, ctx: BlockContext): unknown {
  const def = blockDef(hub, opcode);
  if (!def.run) throw new Error(`积木 ${opcode} 无 run`);
  return def.run(ctx);
}

function evaluateBlock(hub: RegistryHub, opcode: string, ctx: BlockContext): Value {
  const def = blockDef(hub, opcode);
  if (!def.evaluate) throw new Error(`积木 ${opcode} 无 evaluate`);
  const value = def.evaluate(ctx);
  if (value instanceof Promise) throw new Error(`积木 ${opcode} 意外返回 Promise`);
  return value;
}

/** stage 服务替身：固定造型尺寸（getCostumeSize） */
function makeStageService(size: { width: number; height: number }): {
  setBackdropColor: () => void;
  getCostumeSize: (t: TargetApi) => { width: number; height: number };
} {
  return {
    setBackdropColor: () => {},
    getCostumeSize: () => ({ width: size.width, height: size.height }),
  };
}

const STAGE = { width: 480, height: 360 };
/** 20×20 造型、480×360 舞台：x 限位 ±230、y 限位 ±170 */
const SIZE_20 = { width: 20, height: 20 };
const FRAME_MS = 100; // 0.1 秒一帧，方便手算

// ---------- 注册 ----------

describe('注册与 effects 桥', () => {
  it('全部积木类与 18 个成员积木可解析，模块标记为已加载', () => {
    const hub = makeHub();
    for (const cls of LIB_CLASSES) {
      expect(hub.blockClasses.classExists(cls.id), cls.id).toBe(true);
      for (const block of cls.blocks) {
        const resolved = hub.blockClasses.resolveOpcode(block.opcode);
        expect(resolved, block.opcode).toBeDefined();
        expect(resolved?.classId).toBe(cls.id);
      }
    }
    expect(LIB_CLASSES[0]!.blocks).toHaveLength(18);
    expect(hub.modules.state(LIB_MANIFEST.id)).toBe('loaded');
    expect(hub.blockClasses.missingClasses()).toHaveLength(0);
  });

  it('开/关物理写 phys:on，谓词「开启物理？」读取', () => {
    const hub = makeHub();
    const vm = new MockVM();
    const target = new MockTarget('A');
    expect(evaluateBlock(hub, 'ff.physics.enabled', makeCtx(vm, target))).toBe(false);
    runBlock(hub, 'ff.physics.on', makeCtx(vm, target));
    expect(target.effects[PHYS_EFFECT_KEYS.on]).toBe(1);
    expect(evaluateBlock(hub, 'ff.physics.enabled', makeCtx(vm, target))).toBe(true);
    runBlock(hub, 'ff.physics.off', makeCtx(vm, target));
    expect(target.effects[PHYS_EFFECT_KEYS.on]).toBe(0);
    expect(evaluateBlock(hub, 'ff.physics.enabled', makeCtx(vm, target))).toBe(false);
  });

  it('设/变速度写 phys:vx / phys:vy，reporter 读回', () => {
    const hub = makeHub();
    const vm = new MockVM();
    const target = new MockTarget('A');
    runBlock(hub, 'ff.physics.setvx', makeCtx(vm, target, { V: 30 }));
    runBlock(hub, 'ff.physics.setvy', makeCtx(vm, target, { V: -40 }));
    expect(target.effects[PHYS_EFFECT_KEYS.vx]).toBe(30);
    expect(target.effects[PHYS_EFFECT_KEYS.vy]).toBe(-40);
    runBlock(hub, 'ff.physics.changevx', makeCtx(vm, target, { DV: 10 }));
    runBlock(hub, 'ff.physics.changevy', makeCtx(vm, target, { DV: -5 }));
    expect(target.effects[PHYS_EFFECT_KEYS.vx]).toBe(40);
    expect(target.effects[PHYS_EFFECT_KEYS.vy]).toBe(-45);
    expect(evaluateBlock(hub, 'ff.physics.vx', makeCtx(vm, target))).toBe(40);
    expect(evaluateBlock(hub, 'ff.physics.vy', makeCtx(vm, target))).toBe(-45);
    expect(evaluateBlock(hub, 'ff.physics.vx', makeCtx(vm, new MockTarget('B')))).toBe(0);
  });

  it('速度设 NaN 时收敛为 0（块实现不产生 NaN 状态）', () => {
    const hub = makeHub();
    const vm = new MockVM();
    const target = new MockTarget('A');
    runBlock(hub, 'ff.physics.setvx', makeCtx(vm, target, { V: Number.NaN }));
    expect(target.effects[PHYS_EFFECT_KEYS.vx]).toBe(0);
  });

  it('重力写 phys:gravity（默认 900），反弹/摩擦夹取 0-100', () => {
    const hub = makeHub();
    const vm = new MockVM();
    const target = new MockTarget('A');
    runBlock(hub, 'ff.physics.setgravity', makeCtx(vm, target, { G: 1200 }));
    expect(target.effects[PHYS_EFFECT_KEYS.gravity]).toBe(1200);
    runBlock(hub, 'ff.physics.setbounce', makeCtx(vm, target, { B: 150 }));
    expect(target.effects[PHYS_EFFECT_KEYS.bounce]).toBe(100);
    runBlock(hub, 'ff.physics.setbounce', makeCtx(vm, target, { B: -20 }));
    expect(target.effects[PHYS_EFFECT_KEYS.bounce]).toBe(0);
    runBlock(hub, 'ff.physics.setfriction', makeCtx(vm, target, { F: 200 }));
    expect(target.effects[PHYS_EFFECT_KEYS.friction]).toBe(100);
  });

  it('位置 reporter 读 target.x / y', () => {
    const hub = makeHub();
    const vm = new MockVM();
    const target = new MockTarget('A');
    target.x = 12.5;
    target.y = -7;
    expect(evaluateBlock(hub, 'ff.physics.xpos', makeCtx(vm, target))).toBe(12.5);
    expect(evaluateBlock(hub, 'ff.physics.ypos', makeCtx(vm, target))).toBe(-7);
  });
});

// ---------- 纯积分数学 ----------

describe('纯积分器 stepPhysics', () => {
  it('无外力匀速直线：vx=100、1 秒后 x 前进 100', () => {
    const r = stepPhysics({ x: 0, y: 0, vx: 100, vy: 0 }, { gravity: 0, bounce: 0, friction: 0 }, 1000, STAGE, SIZE_20);
    expect(r.x).toBeCloseTo(100);
    expect(r.y).toBeCloseTo(0);
    expect(r.grounded).toBe(false);
  });

  it('重力使 vy 每帧向下累积（+y 向上，重力正数向下）', () => {
    let s = { x: 0, y: 100, vx: 0, vy: 0 };
    s = stepPhysics(s, { gravity: 900, bounce: 0, friction: 0 }, FRAME_MS, STAGE, SIZE_20);
    expect(s.vy).toBeCloseTo(-90); // 900 × 0.1
    expect(s.y).toBeCloseTo(100 - 90 * 0.1); // 半隐式欧拉：先更新速度再位移
    s = stepPhysics(s, { gravity: 900, bounce: 0, friction: 0 }, FRAME_MS, STAGE, SIZE_20);
    expect(s.vy).toBeCloseTo(-180);
    expect(s.y).toBeCloseTo(100 - 90 * 0.1 - 180 * 0.1);
  });

  it('摩擦按每秒百分比指数衰减速度', () => {
    let s = { x: 0, y: 0, vx: 100, vy: 0 };
    s = stepPhysics(s, { gravity: 0, bounce: 0, friction: 50 }, 500, STAGE, SIZE_20);
    // 0.5 秒：100 × 0.5^0.5 ≈ 70.71
    expect(s.vx).toBeCloseTo(100 * Math.sqrt(0.5), 5);
    s = stepPhysics(s, { gravity: 0, bounce: 0, friction: 100 }, 10, STAGE, SIZE_20);
    expect(s.vx).toBe(0); // 摩擦 100 → 立即静止
  });

  it('反弹：越过地板按反弹系数回弹并夹回边界', () => {
    // 从 y=0 以 vy=-2000 下落 0.1 秒（重力 0）：位移 -200，越过地板（-170）
    const r = stepPhysics({ x: 0, y: 0, vx: 0, vy: -2000 }, { gravity: 0, bounce: 80, friction: 0 }, FRAME_MS, STAGE, SIZE_20);
    expect(r.y).toBe(-170); // 夹回地板
    expect(r.vy).toBeCloseTo(2000 * 0.8); // 反弹 80%
    expect(r.grounded).toBe(true);
  });

  it('反弹 0：落地即停在地板（vy 清零）', () => {
    const r = stepPhysics({ x: 0, y: -160, vx: 0, vy: -100 }, { gravity: 900, bounce: 0, friction: 0 }, FRAME_MS, STAGE, SIZE_20);
    expect(r.y).toBe(-170);
    expect(r.vy).toBe(0);
    expect(r.grounded).toBe(true);
  });

  it('左右墙与天花板同样反弹（x 轴速度取反）', () => {
    const left = stepPhysics({ x: -230, y: 0, vx: -50, vy: 0 }, { gravity: 0, bounce: 100, friction: 0 }, FRAME_MS, STAGE, SIZE_20);
    expect(left.x).toBe(-230);
    expect(left.vx).toBeCloseTo(50);
    const right = stepPhysics({ x: 230, y: 0, vx: 50, vy: 0 }, { gravity: 0, bounce: 100, friction: 0 }, FRAME_MS, STAGE, SIZE_20);
    expect(right.x).toBe(230);
    expect(right.vx).toBeCloseTo(-50);
    const top = stepPhysics({ x: 0, y: 160, vx: 0, vy: 200 }, { gravity: 0, bounce: 100, friction: 0 }, FRAME_MS, STAGE, SIZE_20);
    expect(top.y).toBe(170);
    expect(top.vy).toBeCloseTo(-200);
  });

  it('dt ≤ 0 / 非法参数：原样返回，不产生 NaN', () => {
    const same = stepPhysics({ x: 3, y: 4, vx: 5, vy: 6 }, { gravity: Number.NaN, bounce: Number.NaN, friction: Number.NaN }, 0, STAGE, SIZE_20);
    expect(same.x).toBe(3);
    expect(same.vx).toBe(5);
    const neg = stepPhysics({ x: 3, y: 4, vx: 5, vy: 6 }, { gravity: 900, bounce: 0, friction: 0 }, -50, STAGE, SIZE_20);
    expect(neg.y).toBe(4);
    expect(neg.vy).toBe(6);
  });

  it('isAtFloor：贴住地板限位即真（含容差）', () => {
    expect(isAtFloor({ x: 0, y: -170 }, STAGE, SIZE_20)).toBe(true);
    expect(isAtFloor({ x: 0, y: -170 + 0.001 }, STAGE, SIZE_20)).toBe(false);
    expect(isAtFloor({ x: 0, y: -170 + GROUNDED_EPSILON / 2 }, STAGE, SIZE_20)).toBe(true);
    expect(isAtFloor({ x: 0, y: 0 }, STAGE, SIZE_20)).toBe(false);
  });
});

// ---------- PhysicsService（宿主挂接） ----------

describe('PhysicsService 宿主服务', () => {
  it('step 只积分开启物理的目标，写回 x/y 与 phys:vx/vy', () => {
    const svc = new PhysicsService();
    const on = new MockTarget('on');
    const off = new MockTarget('off');
    on.effects[PHYS_EFFECT_KEYS.on] = 1;
    on.effects[PHYS_EFFECT_KEYS.vx] = 100;
    on.effects[PHYS_EFFECT_KEYS.gravity] = 0;
    svc.step(500, on);
    svc.step(500, off);
    expect(on.x).toBeCloseTo(50); // 100 × 0.5 秒
    expect(off.x).toBe(0);
    expect(on.effects[PHYS_EFFECT_KEYS.vx]).toBeCloseTo(100);
  });

  it('isOn 读 effects 桥；stepAll 批量积分（含克隆与已删目标跳过）', () => {
    const svc = new PhysicsService();
    const a = new MockTarget('a');
    const b = new MockTarget('b');
    const dead = new MockTarget('dead');
    a.effects[PHYS_EFFECT_KEYS.on] = 1;
    b.effects[PHYS_EFFECT_KEYS.on] = 1;
    a.effects[PHYS_EFFECT_KEYS.vx] = 100;
    a.effects[PHYS_EFFECT_KEYS.gravity] = 0;
    b.effects[PHYS_EFFECT_KEYS.vy] = 100;
    b.effects[PHYS_EFFECT_KEYS.gravity] = 0;
    dead.effects[PHYS_EFFECT_KEYS.on] = 1;
    dead.exists = false;
    expect(svc.isOn(a)).toBe(true);
    expect(svc.isOn(new MockTarget('c'))).toBe(false);
    svc.stepAll(1000, [a, b, dead]);
    expect(a.x).toBeCloseTo(100); // 100 × 1 秒
    expect(b.y).toBeCloseTo(100);
    expect(dead.y).toBe(0);
  });

  it('缺省参数：未设置重力时按 DEFAULT_GRAVITY 下落', () => {
    const svc = new PhysicsService();
    const t = new MockTarget('A');
    t.effects[PHYS_EFFECT_KEYS.on] = 1;
    svc.step(300, t); // 半隐式欧拉：v = −270，位移 −270 × 0.3 = −81
    expect(t.effects[PHYS_EFFECT_KEYS.vy]).toBeCloseTo(-270);
    expect(t.y).toBeCloseTo(-81);
  });

  it('宿主可注入舞台与造型尺寸提供者（缺省 480×360 / 80×80）', () => {
    const svc = new PhysicsService({
      getStageSize: () => ({ width: 200, height: 100 }),
      getCostumeSize: () => ({ width: 10, height: 10 }),
    });
    const t = new MockTarget('A');
    t.effects[PHYS_EFFECT_KEYS.on] = 1;
    t.effects[PHYS_EFFECT_KEYS.gravity] = 0;
    t.effects[PHYS_EFFECT_KEYS.vy] = -1000;
    svc.step(1000, t); // 位移 −1000，夹回 100/2 − 10/2 = 45
    expect(t.y).toBeCloseTo(-45);
  });

  it('边界反弹后的速度写回 effects（速度报告器反映反弹后速度）', () => {
    const svc = new PhysicsService({ getStageSize: () => STAGE, getCostumeSize: () => SIZE_20 });
    const t = new MockTarget('A');
    t.effects[PHYS_EFFECT_KEYS.on] = 1;
    t.effects[PHYS_EFFECT_KEYS.vx] = -3000;
    t.effects[PHYS_EFFECT_KEYS.gravity] = 0;
    t.effects[PHYS_EFFECT_KEYS.bounce] = 50;
    svc.step(1000, t); // 位移 −3000 → 夹回左墙 −230，vx = 3000×0.5
    expect(t.x).toBe(-230);
    expect(t.effects[PHYS_EFFECT_KEYS.vx]).toBeCloseTo(1500);
  });

  it('宿主 tick 模拟：「开启物理 + 设速度/重力」目标逐帧真实运动并落地', () => {
    // 与 editor-runtime / runtime-boot 相同的挂接方式：服务 + 逐帧 step
    const svc = new PhysicsService({ getStageSize: () => STAGE, getCostumeSize: () => SIZE_20 });
    const vm = new MockVM();
    const hub = makeHub();
    const ball = new MockTarget('小球');
    vm.add(ball);
    // 积木脚本：开启物理 + 设速度 + 设重力（effects 桥写入）
    runBlock(hub, 'ff.physics.on', makeCtx(vm, ball));
    runBlock(hub, 'ff.physics.setvx', makeCtx(vm, ball, { V: 60 }));
    runBlock(hub, 'ff.physics.setvy', makeCtx(vm, ball, { V: 240 }));
    runBlock(hub, 'ff.physics.setgravity', makeCtx(vm, ball, { G: 900 }));
    // 模拟 40 帧 × 50ms 的宿主帧循环
    const positions: number[] = [];
    for (let frame = 0; frame < 40; frame++) {
      svc.stepAll(50, vm.targets());
      positions.push(ball.x);
    }
    // 水平匀速推进（60 单位/秒 × 2 秒 = 120），竖直先升后落，最终落地静止
    expect(positions[0]).toBeGreaterThan(0);
    expect(positions[19]).toBeCloseTo(60, 0);
    expect(ball.x).toBeCloseTo(120, 0);
    expect(ball.y).toBe(-170); // 地板限位
    expect(evaluateBlock(hub, 'ff.physics.landed', makeCtx(vm, ball))).toBe(true);
    expect(evaluateBlock(hub, 'ff.physics.xpos', makeCtx(vm, ball))).toBeCloseTo(120, 0);
    expect(evaluateBlock(hub, 'ff.physics.ypos', makeCtx(vm, ball))).toBe(-170);
  });
});

// ---------- 落地与碰撞谓词 / 等待生成器 ----------

describe('落地与碰撞', () => {
  it('「已落地？」与「等待落地」生成器（宿主 tick 推进后结束）', () => {
    const hub = makeHub();
    const vm = new MockVM();
    vm.services.set('stage', makeStageService(SIZE_20));
    const ball = new MockTarget('A');
    ball.effects[PHYS_EFFECT_KEYS.on] = 1;
    ball.y = 100;
    expect(evaluateBlock(hub, 'ff.physics.landed', makeCtx(vm, ball))).toBe(false);
    const gen = runBlock(hub, 'ff.physics.waitlanded', makeCtx(vm, ball)) as Generator<
      void,
      void,
      unknown
    >;
    expect(gen.next().done).toBe(false); // 未落地：继续等
    // 宿主积分若干帧直到落地
    const svc = new PhysicsService({ getStageSize: () => STAGE, getCostumeSize: () => SIZE_20 });
    for (let frame = 0; frame < 30; frame++) svc.step(50, ball);
    expect(ball.y).toBe(-170);
    expect(gen.next().done).toBe(true);
  });

  it('物理未开启时「等待落地」立即返回（不空等）', () => {
    const hub = makeHub();
    const vm = new MockVM();
    const ball = new MockTarget('A');
    ball.y = 100;
    const gen = runBlock(hub, 'ff.physics.waitlanded', makeCtx(vm, ball)) as Generator<
      void,
      void,
      unknown
    >;
    expect(gen.next().done).toBe(true);
  });

  it('已在地板上时「等待落地」立即完成', () => {
    const hub = makeHub();
    const vm = new MockVM();
    vm.services.set('stage', makeStageService(SIZE_20));
    const ball = new MockTarget('A');
    ball.y = -170;
    const gen = runBlock(hub, 'ff.physics.waitlanded', makeCtx(vm, ball)) as Generator<
      void,
      void,
      unknown
    >;
    expect(gen.next().done).toBe(true);
  });

  it('「碰到？」AABB 判定（任意 / 指定目标 / 未命中）', () => {
    const hub = makeHub();
    const vm = new MockVM();
    vm.services.set('stage', makeStageService(SIZE_20));
    const a = new MockTarget('甲');
    const b = new MockTarget('乙');
    const far = new MockTarget('远处的丙');
    a.x = 0;
    b.x = 30; // |30| <= (20+20)/2 = 20？否 → 刚好不碰
    far.x = 500;
    vm.add(a);
    vm.add(b);
    vm.add(far);
    expect(evaluateBlock(hub, 'ff.physics.touching', makeCtx(vm, a, {}, { TARGET: '任意' }))).toBe(false);
    b.x = 15;
    expect(evaluateBlock(hub, 'ff.physics.touching', makeCtx(vm, a, {}, { TARGET: '任意' }))).toBe(true);
    expect(evaluateBlock(hub, 'ff.physics.touching', makeCtx(vm, a, {}, { TARGET: '乙' }))).toBe(true);
    expect(evaluateBlock(hub, 'ff.physics.touching', makeCtx(vm, a, {}, { TARGET: '远处的丙' }))).toBe(false);
    expect(evaluateBlock(hub, 'ff.physics.touching', makeCtx(vm, a, {}, { TARGET: '不存在' }))).toBe(false);
  });

  it('「等待碰到」生成器：目标接近后结束；指定目标不存在立即返回', () => {
    const hub = makeHub();
    const vm = new MockVM();
    vm.services.set('stage', makeStageService(SIZE_20));
    const a = new MockTarget('甲');
    const b = new MockTarget('乙');
    b.x = 500;
    vm.add(a);
    vm.add(b);
    const missing = runBlock(hub, 'ff.physics.waittouch', makeCtx(vm, a, {}, { TARGET: '不存在' })) as Generator<
      void,
      void,
      unknown
    >;
    expect(missing.next().done).toBe(true);
    const gen = runBlock(hub, 'ff.physics.waittouch', makeCtx(vm, a, {}, { TARGET: '乙' })) as Generator<
      void,
      void,
      unknown
    >;
    expect(gen.next().done).toBe(false);
    b.x = 10; // 下一帧靠近
    expect(gen.next().done).toBe(true);
  });

  it('无 stage 服务时尺寸按 80×80 兜底，谓词仍可用', () => {
    const hub = makeHub();
    const vm = new MockVM();
    const a = new MockTarget('甲');
    const b = new MockTarget('乙');
    b.x = 79; // (80+80)/2 = 80：80×80 兜底下相碰
    vm.add(a);
    vm.add(b);
    expect(evaluateBlock(hub, 'ff.physics.touching', makeCtx(vm, a, {}, { TARGET: '任意' }))).toBe(true);
    b.x = 81;
    expect(evaluateBlock(hub, 'ff.physics.touching', makeCtx(vm, a, {}, { TARGET: '任意' }))).toBe(false);
  });

  it('服务键名为 "physics"，所有积木在无服务环境不抛异常', () => {
    expect(PHYSICS_SERVICE_KEY).toBe('physics');
    const hub = makeHub();
    const vm = new MockVM();
    const target = new MockTarget('A');
    expect(() => runBlock(hub, 'ff.physics.on', makeCtx(vm, target))).not.toThrow();
    expect(() => runBlock(hub, 'ff.physics.setvx', makeCtx(vm, target, { V: 1 }))).not.toThrow();
    expect(() => runBlock(hub, 'ff.physics.setgravity', makeCtx(vm, target, { G: 1 }))).not.toThrow();
    expect(() => evaluateBlock(hub, 'ff.physics.landed', makeCtx(vm, target))).toBeDefined();
  });
});
