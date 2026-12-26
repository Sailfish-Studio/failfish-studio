/**
 * lib-math 规格：类注册可解析、噪声确定性、向量数值、数学扩展与字符串块语义
 * （含正则非法模式不抛）。
 */
import { describe, expect, it } from 'vitest';
import { RegistryHub, CORE_BLOCKS_MANIFEST, CORE_BLOCK_CLASSES } from '@failfish-studio/core';
import type { BlockContext, BlockDefinition, TargetApi, VMFacade, Value } from '@failfish-studio/core';
import { LIB_CLASSES, LIB_MANIFEST, registerLibrary } from '../src';

// ---------- 测试替身 ----------

class MockTarget implements TargetApi {
  readonly id = 't1';
  readonly name = '角色1';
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
  readonly nodeId = 't1';

  getVar(): Value | undefined {
    return undefined;
  }
  setVar(): void {}
  getList(): readonly Value[] | undefined {
    return undefined;
  }
  setList(): void {}
}

class MockVM implements VMFacade {
  readonly running = true;
  readonly turbo = false;
  now(): number {
    return 0;
  }
  broadcast(): void {}
  stopAll(): void {}
  stopTarget(): void {}
  keyPressed(): boolean {
    return false;
  }
  createCloneOf(): TargetApi | null {
    return null;
  }
  targets(): readonly TargetApi[] {
    return [];
  }
  varDefault(): Value {
    return 0;
  }
}

const EMPTY_BLOCK = { id: 'b0', opcode: '', inputs: {}, fields: {} as Record<string, string>, literals: {}, branches: [], next: null };
const EMPTY_SCRIPT = { id: 's0', x: 0, y: 0, top: null, blocks: {} };

function makeCtx(args: Record<string, Value>, fields: Record<string, string> = {}): BlockContext {
  const vm = new MockVM();
  const target = new MockTarget();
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

function evaluate(hub: RegistryHub, opcode: string, args: Record<string, Value> = {}): Value {
  const resolved = hub.blockClasses.resolveOpcode(opcode);
  if (!resolved) throw new Error(`积木未注册: ${opcode}`);
  const def: BlockDefinition = resolved.def;
  if (!def.evaluate) throw new Error(`积木 ${opcode} 无 evaluate`);
  const value = def.evaluate(makeCtx(args));
  if (value instanceof Promise) throw new Error(`积木 ${opcode} 意外返回 Promise`);
  return value;
}

function run(hub: RegistryHub, opcode: string, args: Record<string, Value> = {}): unknown {
  const resolved = hub.blockClasses.resolveOpcode(opcode);
  if (!resolved) throw new Error(`积木未注册: ${opcode}`);
  const def: BlockDefinition = resolved.def;
  if (!def.run) throw new Error(`积木 ${opcode} 无 run`);
  return def.run(makeCtx(args));
}

// ---------- 注册 ----------

describe('类注册可解析', () => {
  it('全部类与成员积木 opcode 可解析，模块标记为已加载', () => {
    const hub = makeHub();
    for (const cls of LIB_CLASSES) {
      expect(hub.blockClasses.classExists(cls.id), cls.id).toBe(true);
      for (const block of cls.blocks) {
        const resolved = hub.blockClasses.resolveOpcode(block.opcode);
        expect(resolved, block.opcode).toBeDefined();
        expect(resolved?.classId).toBe(cls.id);
      }
    }
    expect(hub.modules.state(LIB_MANIFEST.id)).toBe('loaded');
    expect(hub.blockClasses.missingClasses()).toHaveLength(0);
  });

  it('与核心运算类无 opcode 冲突', () => {
    const hub = makeHub();
    // 核心类与类库类全部注册成功即无冲突（注册表会拒绝冲突 opcode）
    expect(hub.blockClasses.resolveOpcode('ff.operator.add')).toBeDefined();
    expect(hub.blockClasses.resolveOpcode('ff.math.pow')).toBeDefined();
  });
});

// ---------- ff.noise 柏林噪声 ----------

describe('ff.noise 柏林噪声', () => {
  it('同种子同值（确定性）', () => {
    const hub = makeHub();
    run(hub, 'ff.noise.seed', { SEED: 42 });
    const a = evaluate(hub, 'ff.noise.value', { X: 0.3 });
    const b = evaluate(hub, 'ff.noise.value', { X: 0.3 });
    expect(a).toBe(b);
    const a2 = evaluate(hub, 'ff.noise.value2d', { X: 1.5, Y: -2.5 });
    const b2 = evaluate(hub, 'ff.noise.value2d', { X: 1.5, Y: -2.5 });
    expect(a2).toBe(b2);
    // 不同坐标一般不同
    const c = evaluate(hub, 'ff.noise.value', { X: 0.7 });
    expect(c).not.toBe(a);
  });

  it('不同种子产生不同噪声', () => {
    const hub = makeHub();
    const samples = [0.3, 1.1, 2.7, 4.9, 6.1, 9.5];
    run(hub, 'ff.noise.seed', { SEED: 1 });
    const values1 = samples.map((x) => evaluate(hub, 'ff.noise.value', { X: x }));
    run(hub, 'ff.noise.seed', { SEED: 2 });
    const values2 = samples.map((x) => evaluate(hub, 'ff.noise.value', { X: x }));
    // 至少一个采样点不同（全部撞同值的概率可忽略）
    expect(values1.some((v, i) => v !== values2[i])).toBe(true);
    // 重置回种子 1 后完全复现
    run(hub, 'ff.noise.seed', { SEED: 1 });
    const values1Again = samples.map((x) => evaluate(hub, 'ff.noise.value', { X: x }));
    expect(values1Again).toEqual(values1);
  });

  it('噪声输出有界且非法输入兜底 0', () => {
    const hub = makeHub();
    for (let i = 0; i < 64; i++) {
      const x = i * 0.37;
      const v = evaluate(hub, 'ff.noise.value', { X: x });
      expect(Math.abs(Number(v))).toBeLessThanOrEqual(2);
      const v2 = evaluate(hub, 'ff.noise.value2d', { X: x, Y: -x });
      expect(Math.abs(Number(v2))).toBeLessThanOrEqual(2);
    }
    // NaN 字符串输入不抛、按 0 兜底
    expect(evaluate(hub, 'ff.noise.value', { X: 'abc' })).toBe(evaluate(hub, 'ff.noise.value', { X: 0 }));
    expect(() => evaluate(hub, 'ff.noise.value2d', { X: 'abc', Y: 'xyz' })).not.toThrow();
  });

  it('随机小数在 [0, 1) 内', () => {
    const hub = makeHub();
    for (let i = 0; i < 16; i++) {
      const v = evaluate(hub, 'ff.noise.random');
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});

// ---------- ff.vector 向量 ----------

describe('ff.vector 向量', () => {
  it('长度 / 点积 / 角度', () => {
    const hub = makeHub();
    expect(evaluate(hub, 'ff.vector.length', { VX: 3, VY: 4 })).toBe(5);
    expect(evaluate(hub, 'ff.vector.dot', { VX: 1, VY: 2, WX: 3, WY: 4 })).toBe(11);
    expect(evaluate(hub, 'ff.vector.angle', { VX: 1, VY: 1 })).toBeCloseTo(45);
    expect(evaluate(hub, 'ff.vector.angle', { VX: 1, VY: 0 })).toBeCloseTo(0);
    expect(evaluate(hub, 'ff.vector.angle', { VX: 0, VY: 1 })).toBeCloseTo(90);
    expect(evaluate(hub, 'ff.vector.angle', { VX: -1, VY: 0 })).toBeCloseTo(180);
  });

  it('归一化（零向量安全 0）', () => {
    const hub = makeHub();
    expect(evaluate(hub, 'ff.vector.normx', { VX: 3, VY: 4 })).toBeCloseTo(0.6);
    expect(evaluate(hub, 'ff.vector.normy', { VX: 3, VY: 4 })).toBeCloseTo(0.8);
    expect(evaluate(hub, 'ff.vector.normx', { VX: 0, VY: 0 })).toBe(0);
    expect(evaluate(hub, 'ff.vector.normy', { VX: 0, VY: 0 })).toBe(0);
  });

  it('插值与沿向量移动', () => {
    const hub = makeHub();
    expect(evaluate(hub, 'ff.vector.lerp', { A: 10, B: 20, T: 0.5 })).toBe(15);
    expect(evaluate(hub, 'ff.vector.lerp', { A: 10, B: 20, T: 0 })).toBe(10);
    expect(evaluate(hub, 'ff.vector.lerp', { A: 10, B: 20, T: 1 })).toBe(20);

    const ctx = makeCtx({ VX: 3, VY: 4, STEPS: 10 });
    const resolved = hub.blockClasses.resolveOpcode('ff.vector.move');
    expect(resolved).toBeDefined();
    resolved!.def.run!(ctx);
    expect(ctx.target.x).toBeCloseTo(6);
    expect(ctx.target.y).toBeCloseTo(8);

    // 零向量安全跳过
    const ctx0 = makeCtx({ VX: 0, VY: 0, STEPS: 10 });
    resolved!.def.run!(ctx0);
    expect(ctx0.target.x).toBe(0);
    expect(ctx0.target.y).toBe(0);
  });
});

// ---------- ff.math 数学扩展 ----------

describe('ff.math 数学扩展', () => {
  it('幂 / 对数 / e（非有限结果兜底 0）', () => {
    const hub = makeHub();
    expect(evaluate(hub, 'ff.math.pow', { X: 2, N: 10 })).toBe(1024);
    expect(evaluate(hub, 'ff.math.pow', { X: 2, N: -1 })).toBeCloseTo(0.5);
    // 负底非整指数 → NaN → 0
    expect(evaluate(hub, 'ff.math.pow', { X: -8, N: 0.5 })).toBe(0);
    expect(evaluate(hub, 'ff.math.log', { X: Math.E })).toBeCloseTo(1);
    expect(evaluate(hub, 'ff.math.log', { X: 0 })).toBe(0); // -Infinity 兜底
    expect(evaluate(hub, 'ff.math.log', { X: -1 })).toBe(0); // NaN 兜底
    expect(evaluate(hub, 'ff.math.e')).toBeCloseTo(Math.E);
  });

  it('弧度 / 角度互转', () => {
    const hub = makeHub();
    expect(evaluate(hub, 'ff.math.toradians', { DEG: 180 })).toBeCloseTo(Math.PI);
    expect(evaluate(hub, 'ff.math.toradians', { DEG: 90 })).toBeCloseTo(Math.PI / 2);
    expect(evaluate(hub, 'ff.math.todegrees', { RAD: Math.PI })).toBeCloseTo(180);
    expect(evaluate(hub, 'ff.math.todegrees', { RAD: 0 })).toBe(0);
  });

  it('最大值 / 最小值 / 限制', () => {
    const hub = makeHub();
    expect(evaluate(hub, 'ff.math.max', { X: 3, Y: 7 })).toBe(7);
    expect(evaluate(hub, 'ff.math.max', { X: 9, Y: -1 })).toBe(9);
    expect(evaluate(hub, 'ff.math.min', { X: 3, Y: 7 })).toBe(3);
    expect(evaluate(hub, 'ff.math.clamp', { X: 5, MIN: 1, MAX: 3 })).toBe(3);
    expect(evaluate(hub, 'ff.math.clamp', { X: 0, MIN: 1, MAX: 3 })).toBe(1);
    expect(evaluate(hub, 'ff.math.clamp', { X: 2, MIN: 1, MAX: 3 })).toBe(2);
    // 上下限写反自动交换
    expect(evaluate(hub, 'ff.math.clamp', { X: 0, MIN: 3, MAX: 1 })).toBe(1);
  });
});

// ---------- ff.string 字符串与正则 ----------

describe('ff.string 字符串与正则', () => {
  it('长度（按码点）/ 大小写 / 拼接', () => {
    const hub = makeHub();
    expect(evaluate(hub, 'ff.string.length', { S: 'abc' })).toBe(3);
    expect(evaluate(hub, 'ff.string.length', { S: '中文' })).toBe(2);
    expect(evaluate(hub, 'ff.string.upper', { S: 'aBc你好' })).toBe('ABC你好');
    expect(evaluate(hub, 'ff.string.lower', { S: 'AbC你好' })).toBe('abc你好');
    expect(evaluate(hub, 'ff.string.join', { A: 'ab', B: 'cd' })).toBe('abcd');
    expect(evaluate(hub, 'ff.string.join', { A: 1, B: 2 })).toBe('12'); // 数字按显示格式化
  });

  it('取字符 / 查位置 / 替换 / 分段', () => {
    const hub = makeHub();
    expect(evaluate(hub, 'ff.string.charat', { S: '中文ab', I: 1 })).toBe('中');
    expect(evaluate(hub, 'ff.string.charat', { S: '中文ab', I: 3 })).toBe('a');
    expect(evaluate(hub, 'ff.string.charat', { S: 'abc', I: 9 })).toBe('');
    expect(evaluate(hub, 'ff.string.charat', { S: 'abc', I: 0 })).toBe('');
    expect(evaluate(hub, 'ff.string.indexof', { S: 'banana', SUB: 'na' })).toBe(3);
    expect(evaluate(hub, 'ff.string.indexof', { S: 'banana', SUB: 'x' })).toBe(0);
    expect(evaluate(hub, 'ff.string.replace', { S: 'a-b-c', FROM: '-', TO: '+' })).toBe('a+b+c');
    expect(evaluate(hub, 'ff.string.replace', { S: 'aaa', FROM: 'a', TO: 'bc' })).toBe('bcbcbc');
    expect(evaluate(hub, 'ff.string.replace', { S: 'abc', FROM: '', TO: 'x' })).toBe('abc');
    expect(evaluate(hub, 'ff.string.split', { SEP: ',', S: 'a,b,c', I: 2 })).toBe('b');
    expect(evaluate(hub, 'ff.string.split', { SEP: ',', S: 'a,b,c', I: 4 })).toBe('');
    expect(evaluate(hub, 'ff.string.split', { SEP: '', S: 'abc', I: 1 })).toBe('abc');
    expect(evaluate(hub, 'ff.string.split', { SEP: '', S: 'abc', I: 2 })).toBe('');
  });

  it('正则匹配 / 取组：非法模式不抛，返回 false / 空串', () => {
    const hub = makeHub();
    expect(evaluate(hub, 'ff.string.matches', { S: '12345', P: '^\\d+$' })).toBe(true);
    expect(evaluate(hub, 'ff.string.matches', { S: '12a45', P: '^\\d+$' })).toBe(false);
    expect(evaluate(hub, 'ff.string.matches', { S: 'anything', P: '(' })).toBe(false); // 非法模式
    expect(evaluate(hub, 'ff.string.regexgroup', { P: '(\\d+)-(\\d+)', S: '10-20', G: 0 })).toBe('10-20');
    expect(evaluate(hub, 'ff.string.regexgroup', { P: '(\\d+)-(\\d+)', S: '10-20', G: 1 })).toBe('10');
    expect(evaluate(hub, 'ff.string.regexgroup', { P: '(\\d+)-(\\d+)', S: '10-20', G: 2 })).toBe('20');
    expect(evaluate(hub, 'ff.string.regexgroup', { P: '(\\d+)-(\\d+)', S: 'no-match', G: 1 })).toBe('');
    expect(evaluate(hub, 'ff.string.regexgroup', { P: '(\\d+)-(\\d+)', S: '10-20', G: 9 })).toBe('');
    expect(evaluate(hub, 'ff.string.regexgroup', { P: '(', S: '10-20', G: 1 })).toBe(''); // 非法模式
    expect(evaluate(hub, 'ff.string.regexgroup', { P: 'a(', S: '10-20', G: 1 })).toBe('');
  });
});
