/**
 * lib-2d-essentials 规格：注册 / 继承 / 各类块行为 / 服务缺失降级。
 * 测试替身实现 TargetApi 与 VMFacade（含 VirtualMachine 的服务定位器、
 * 舞台尺寸与 pointerDown 扩展），可控时钟驱动生成器块。
 */
import { describe, expect, it, vi } from 'vitest';
import { RegistryHub, CORE_BLOCKS_MANIFEST, CORE_BLOCK_CLASSES } from '@failfish-studio/core';
import type {
  BlockContext,
  BlockDefinition,
  TargetApi,
  VMFacade,
  Value,
} from '@failfish-studio/core';
import { LIB_CLASSES, LIB_MANIFEST, registerLibrary } from '../src';
import type { StageService } from '../src';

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
  /** 可控时钟（ms） */
  clock = 0;
  readonly keys = new Set<string>();
  readonly services = new Map<string, unknown>();
  stageWidth = 480;
  stageHeight = 360;
  pointer = false;
  private readonly allTargets: TargetApi[] = [];

  now(): number {
    return this.clock;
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
  // VirtualMachine 的服务定位器 / 指针状态扩展（stageWidth/stageHeight 为公开字段）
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

/** stage 服务替身：可指定造型名单与造型尺寸 */
function makeStageService(costumes: string[], size: { width: number; height: number }): StageService {
  let color = '#ffffff';
  return {
    setBackdropColor: (c: string) => {
      color = c;
    },
    getBackdropColor: () => color,
    getCostumeSize: () => ({ width: size.width, height: size.height }),
    costumeName: (target: TargetApi, index?: number) => {
      const i = index ?? target.costumeIndex;
      return i >= 0 && i < costumes.length ? costumes[i] : undefined;
    },
  };
}

/** audio 服务替身：记录调用 */
function makeAudioService() {
  const played: string[] = [];
  let stopAllCount = 0;
  let volume = 100;
  const service = {
    play: (assetId: string) => {
      played.push(assetId);
      return { stop: () => {}, done: Promise.resolve() };
    },
    stopAll: () => {
      stopAllCount += 1;
    },
    setVolume: (v: number) => {
      volume = v;
    },
    volume: () => volume,
  };
  return {
    played,
    getStopAllCount: () => stopAllCount,
    service,
  };
}

// ---------- 注册与继承 ----------

describe('注册与继承', () => {
  it('全部积木类与成员积木可解析，模块标记为已加载', () => {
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

  it('ff.motion2d 跨包继承 ff.object（父类积木在子类中可解析）', () => {
    const hub = makeHub();
    const resolved = hub.blockClasses.getResolved('ff.motion2d');
    expect(resolved).toBeDefined();
    expect(resolved!.chain.map((c) => c.id)).toEqual(['ff.object', 'ff.motion2d']);
    // 「移到 x: %X y: %Y」继承自 ff.object，motion2d 的展平积木表可解析
    expect(resolved!.blocks.has('ff.object.moveto')).toBe(true);
    expect(resolved!.blocks.get('ff.object.moveto')?.spec).toBe('移到 x: %X y: %Y');
    expect(hub.blockClasses.resolveOpcode('ff.object.moveto')).toBeDefined();
    // 运行继承来的积木同样生效
    const vm = new MockVM();
    const target = new MockTarget('A');
    runBlock(hub, 'ff.object.moveto', makeCtx(vm, target, { X: 12, Y: -3 }));
    expect(target.x).toBe(12);
    expect(target.y).toBe(-3);
  });

  it('ff.looks.ext 库内继承 ff.looks', () => {
    const hub = makeHub();
    const resolved = hub.blockClasses.getResolved('ff.looks.ext');
    expect(resolved).toBeDefined();
    expect(resolved!.chain.map((c) => c.id)).toEqual(['ff.looks', 'ff.looks.ext']);
    expect(resolved!.blocks.has('ff.looks.say')).toBe(true);
    expect(resolved!.blocks.has('ff.looks.ext.sayfor')).toBe(true);
  });
});

// ---------- ff.looks 外观 ----------

describe('ff.looks 外观', () => {
  it('说/思考/清空气泡写 target.say（空文本清空）', () => {
    const hub = makeHub();
    const vm = new MockVM();
    const target = new MockTarget('角色1');
    runBlock(hub, 'ff.looks.say', makeCtx(vm, target, { TEXT: '你好' }));
    expect(target.say).toEqual({ text: '你好', kind: 'say' });
    runBlock(hub, 'ff.looks.think', makeCtx(vm, target, { TEXT: '嗯' }));
    expect(target.say).toEqual({ text: '嗯', kind: 'think' });
    runBlock(hub, 'ff.looks.say', makeCtx(vm, target, { TEXT: '' }));
    expect(target.say).toBeNull();
    runBlock(hub, 'ff.looks.say', makeCtx(vm, target, { TEXT: '再说一句' }));
    runBlock(hub, 'ff.looks.clearbubble', makeCtx(vm, target));
    expect(target.say).toBeNull();
  });

  it('切换造型 / 下一造型 / 造型名 / 造型编号', () => {
    const hub = makeHub();
    const vm = new MockVM();
    const target = new MockTarget('角色1');
    vm.services.set('stage', makeStageService(['造型A', '造型B', '造型C'], { width: 80, height: 80 }));

    runBlock(hub, 'ff.looks.switchcostume', makeCtx(vm, target, {}, { COSTUME: '造型C' }));
    expect(target.costumeIndex).toBe(2);
    runBlock(hub, 'ff.looks.nextcostume', makeCtx(vm, target));
    expect(target.costumeIndex).toBe(0); // 越界安全循环
    runBlock(hub, 'ff.looks.nextcostume', makeCtx(vm, target));
    expect(target.costumeIndex).toBe(1);
    expect(evaluateBlock(hub, 'ff.looks.costumename', makeCtx(vm, target))).toBe('造型B');
    expect(evaluateBlock(hub, 'ff.looks.costumenumber', makeCtx(vm, target))).toBe(2);
    // 按名未命中且非数字：保持原造型
    runBlock(hub, 'ff.looks.switchcostume', makeCtx(vm, target, {}, { COSTUME: '不存在的造型' }));
    expect(target.costumeIndex).toBe(1);
    // 有名单时数字也走越界安全循环
    runBlock(hub, 'ff.looks.switchcostume', makeCtx(vm, target, {}, { COSTUME: '5' }));
    expect(target.costumeIndex).toBe(1); // (5-1) mod 3
  });

  it('无 stage 服务时：按编号兜底切换、造型名回退编号', () => {
    const hub = makeHub();
    const vm = new MockVM();
    const target = new MockTarget('角色1');
    runBlock(hub, 'ff.looks.switchcostume', makeCtx(vm, target, {}, { COSTUME: '2' }));
    expect(target.costumeIndex).toBe(1);
    expect(evaluateBlock(hub, 'ff.looks.costumename', makeCtx(vm, target))).toBe('2');
    runBlock(hub, 'ff.looks.nextcostume', makeCtx(vm, target));
    expect(target.costumeIndex).toBe(2);
  });

  it('特效设置夹取 0-100，清除全部特效归零', () => {
    const hub = makeHub();
    const vm = new MockVM();
    const target = new MockTarget('角色1');
    runBlock(hub, 'ff.looks.seteffect', makeCtx(vm, target, { VALUE: 120 }, { EFFECT: '透明度' }));
    expect(target.effects.ghost).toBe(100);
    runBlock(hub, 'ff.looks.seteffect', makeCtx(vm, target, { VALUE: -5 }, { EFFECT: '亮度' }));
    expect(target.effects.brightness).toBe(0);
    runBlock(hub, 'ff.looks.seteffect', makeCtx(vm, target, { VALUE: 42 }, { EFFECT: '透明度' }));
    expect(target.effects.ghost).toBe(42);
    runBlock(hub, 'ff.looks.cleareffects', makeCtx(vm, target));
    expect(target.effects.ghost).toBe(0);
    expect(target.effects.brightness).toBe(0);
  });

  it('图层：移到最前 / 移到最后 / 相对调整', () => {
    const hub = makeHub();
    const vm = new MockVM();
    const a = new MockTarget('A');
    const b = new MockTarget('B');
    a.zIndex = 0;
    b.zIndex = 5;
    vm.add(a);
    vm.add(b);
    runBlock(hub, 'ff.looks.goforward', makeCtx(vm, a));
    expect(a.zIndex).toBe(6);
    runBlock(hub, 'ff.looks.changez', makeCtx(vm, a, { N: 3 }));
    expect(a.zIndex).toBe(9);
    runBlock(hub, 'ff.looks.gobackward', makeCtx(vm, a));
    expect(a.zIndex).toBe(4); // 全场最小 5（B），再 -1
  });
});

// ---------- ff.motion2d 移动扩展 ----------

describe('ff.motion2d 移动扩展', () => {
  it('朝向方向移动：0°=+x，90°=+y', () => {
    const hub = makeHub();
    const vm = new MockVM();
    const target = new MockTarget('A');
    runBlock(hub, 'ff.motion2d.move', makeCtx(vm, target, { DEG: 0, STEPS: 10 }));
    expect(target.x).toBeCloseTo(10);
    expect(target.y).toBeCloseTo(0);
    runBlock(hub, 'ff.motion2d.move', makeCtx(vm, target, { DEG: 90, STEPS: 10 }));
    expect(target.x).toBeCloseTo(10);
    expect(target.y).toBeCloseTo(10);
  });

  it('滑行：按经过时间插值，到期精确落点', () => {
    const hub = makeHub();
    const vm = new MockVM();
    const target = new MockTarget('A');
    vm.clock = 0;
    const gen = runBlock(hub, 'ff.motion2d.glide', makeCtx(vm, target, { X: 100, Y: 50, SECONDS: 1 })) as Generator<
      void,
      void,
      unknown
    >;
    expect(gen.next().done).toBe(false); // t=0
    vm.clock = 500;
    expect(gen.next().done).toBe(false); // t=0.5
    expect(target.x).toBeCloseTo(50);
    expect(target.y).toBeCloseTo(25);
    vm.clock = 1000;
    const done = gen.next();
    expect(done.done).toBe(true);
    expect(target.x).toBe(100);
    expect(target.y).toBe(50);
  });

  it('滑行 0 秒：立即到达', () => {
    const hub = makeHub();
    const vm = new MockVM();
    const target = new MockTarget('A');
    const gen = runBlock(hub, 'ff.motion2d.glide', makeCtx(vm, target, { X: 7, Y: 8, SECONDS: 0 })) as Generator<
      void,
      void,
      unknown
    >;
    expect(gen.next().done).toBe(true);
    expect(target.x).toBe(7);
    expect(target.y).toBe(8);
  });

  it('碰到边缘就反弹：回夹 + 按轴镜像旋转', () => {
    const hub = makeHub();
    const vm = new MockVM();
    vm.services.set('stage', makeStageService(['a'], { width: 40, height: 20 }));
    const target = new MockTarget('A');
    vm.add(target);

    // 右缘：x 夹回 480/2-40/2=220，θ→180-θ
    target.x = 250;
    target.rotation = 30;
    runBlock(hub, 'ff.motion2d.bounce', makeCtx(vm, target));
    expect(target.x).toBe(220);
    expect(target.rotation).toBe(150);

    // 左缘：同样水平镜像
    target.x = -250;
    target.rotation = 30;
    runBlock(hub, 'ff.motion2d.bounce', makeCtx(vm, target));
    expect(target.x).toBe(-220);
    expect(target.rotation).toBe(150);

    // 上缘：y 夹回 360/2-20/2=170，θ→-θ
    target.x = 0;
    target.y = 200;
    target.rotation = 30;
    runBlock(hub, 'ff.motion2d.bounce', makeCtx(vm, target));
    expect(target.y).toBe(170);
    expect(target.rotation).toBe(-30);

    // 角落：两轴各自翻转（180-θ 后再 -θ）
    target.x = 250;
    target.y = 200;
    target.rotation = 30;
    runBlock(hub, 'ff.motion2d.bounce', makeCtx(vm, target));
    expect(target.x).toBe(220);
    expect(target.y).toBe(170);
    expect(target.rotation).toBe(-150);

    // 界内：不动
    target.x = 10;
    target.y = 10;
    target.rotation = 45;
    runBlock(hub, 'ff.motion2d.bounce', makeCtx(vm, target));
    expect(target.x).toBe(10);
    expect(target.rotation).toBe(45);
  });

  it('无 stage 服务时造型尺寸按 80 兜底', () => {
    const hub = makeHub();
    const vm = new MockVM();
    const target = new MockTarget('A');
    target.x = 250;
    target.rotation = 0;
    runBlock(hub, 'ff.motion2d.bounce', makeCtx(vm, target));
    expect(target.x).toBe(200); // 480/2-80/2
  });
});

// ---------- ff.sensing 感知 ----------

describe('ff.sensing 感知', () => {
  it('按键与鼠标按下', () => {
    const hub = makeHub();
    const vm = new MockVM();
    const target = new MockTarget('A');
    vm.keys.add('空格');
    expect(evaluateBlock(hub, 'ff.sensing.keydown', makeCtx(vm, target, {}, { KEY: '空格' }))).toBe(true);
    expect(evaluateBlock(hub, 'ff.sensing.keydown', makeCtx(vm, target, {}, { KEY: 'a' }))).toBe(false);
    vm.pointer = true;
    expect(evaluateBlock(hub, 'ff.sensing.mousedown', makeCtx(vm, target))).toBe(true);
    vm.pointer = false;
    expect(evaluateBlock(hub, 'ff.sensing.mousedown', makeCtx(vm, target))).toBe(false);
  });

  it('计时器：复位改起点，读数随经过时间增长', () => {
    const hub = makeHub();
    const vm = new MockVM();
    const target = new MockTarget('A');
    vm.clock = 5000;
    const before = evaluateBlock(hub, 'ff.sensing.timer', makeCtx(vm, target));
    expect(before).toBeGreaterThanOrEqual(0);
    runBlock(hub, 'ff.sensing.resettimer', makeCtx(vm, target));
    vm.clock = 6500;
    expect(evaluateBlock(hub, 'ff.sensing.timer', makeCtx(vm, target))).toBeCloseTo(1.5);
    vm.clock = 6501;
    expect(evaluateBlock(hub, 'ff.sensing.timer', makeCtx(vm, target))).toBeGreaterThan(1.5);
  });

  it('当前 年/月/日/星期/时/分/秒', () => {
    const hub = makeHub();
    const vm = new MockVM();
    const target = new MockTarget('A');
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date(2026, 0, 2, 3, 4, 5)); // 2026-01-02 周五
      expect(evaluateBlock(hub, 'ff.sensing.current', makeCtx(vm, target, {}, { UNIT: '年' }))).toBe(2026);
      expect(evaluateBlock(hub, 'ff.sensing.current', makeCtx(vm, target, {}, { UNIT: '月' }))).toBe(1);
      expect(evaluateBlock(hub, 'ff.sensing.current', makeCtx(vm, target, {}, { UNIT: '日' }))).toBe(2);
      expect(evaluateBlock(hub, 'ff.sensing.current', makeCtx(vm, target, {}, { UNIT: '星期' }))).toBe('五');
      expect(evaluateBlock(hub, 'ff.sensing.current', makeCtx(vm, target, {}, { UNIT: '时' }))).toBe(3);
      expect(evaluateBlock(hub, 'ff.sensing.current', makeCtx(vm, target, {}, { UNIT: '分' }))).toBe(4);
      expect(evaluateBlock(hub, 'ff.sensing.current', makeCtx(vm, target, {}, { UNIT: '秒' }))).toBe(5);
    } finally {
      vi.useRealTimers();
    }
  });

  it('目标 %TARGET 的 x/y 坐标：自己/按名/未找到', () => {
    const hub = makeHub();
    const vm = new MockVM();
    const self = new MockTarget('自己', 'self1');
    self.x = 3;
    self.y = -4;
    const other = new MockTarget('小球');
    other.x = 12;
    other.y = -7;
    vm.add(self);
    vm.add(other);
    expect(evaluateBlock(hub, 'ff.sensing.xpos', makeCtx(vm, self, {}, { TARGET: '自己' }))).toBe(3);
    expect(evaluateBlock(hub, 'ff.sensing.ypos', makeCtx(vm, self, {}, { TARGET: '自己' }))).toBe(-4);
    expect(evaluateBlock(hub, 'ff.sensing.xpos', makeCtx(vm, self, {}, { TARGET: '小球' }))).toBe(12);
    expect(evaluateBlock(hub, 'ff.sensing.ypos', makeCtx(vm, self, {}, { TARGET: '小球' }))).toBe(-7);
    // 也接受对象 id
    expect(evaluateBlock(hub, 'ff.sensing.xpos', makeCtx(vm, self, {}, { TARGET: 'self1' }))).toBe(3);
    // 未找到按 0
    expect(evaluateBlock(hub, 'ff.sensing.xpos', makeCtx(vm, self, {}, { TARGET: '不存在' }))).toBe(0);
  });
});

// ---------- ff.sound 声音 ----------

describe('ff.sound 声音', () => {
  it('播放 / 播放到完毕 / 停止全部声音', async () => {
    const hub = makeHub();
    const vm = new MockVM();
    const target = new MockTarget('A');
    const spy = makeAudioService();
    vm.services.set('audio', spy.service);

    runBlock(hub, 'ff.sound.play', makeCtx(vm, target, {}, { SOUND: 'pop' }));
    expect(spy.played).toEqual(['pop']);

    const waiting = runBlock(hub, 'ff.sound.playwait', makeCtx(vm, target, {}, { SOUND: 'bing' }));
    await expect(waiting).resolves.toBeUndefined();
    expect(spy.played).toEqual(['pop', 'bing']);

    runBlock(hub, 'ff.sound.stopall', makeCtx(vm, target));
    expect(spy.getStopAllCount()).toBe(1);
  });

  it('无音频服务时安全 no-op（不抛异常）', () => {
    const hub = makeHub();
    const vm = new MockVM();
    const target = new MockTarget('A');
    expect(() => runBlock(hub, 'ff.sound.play', makeCtx(vm, target, {}, { SOUND: 'pop' }))).not.toThrow();
    expect(() => runBlock(hub, 'ff.sound.stopall', makeCtx(vm, target))).not.toThrow();
    const waiting = runBlock(hub, 'ff.sound.playwait', makeCtx(vm, target, {}, { SOUND: 'pop' }));
    expect(waiting).toBeUndefined();
  });

  it('音量：服务可用时走服务', () => {
    const hub = makeHub();
    const vm = new MockVM();
    const target = new MockTarget('A');
    const spy = makeAudioService();
    vm.services.set('audio', spy.service);
    runBlock(hub, 'ff.sound.setvolume', makeCtx(vm, target, { V: 45 }));
    expect(evaluateBlock(hub, 'ff.sound.volume', makeCtx(vm, target))).toBe(45);
    // 越界夹取 0-100
    runBlock(hub, 'ff.sound.setvolume', makeCtx(vm, target, { V: 300 }));
    expect(evaluateBlock(hub, 'ff.sound.volume', makeCtx(vm, target))).toBe(100);
  });

  it('音量：无服务时本地兜底', () => {
    const hub = makeHub();
    const vm = new MockVM();
    const target = new MockTarget('A');
    expect(evaluateBlock(hub, 'ff.sound.volume', makeCtx(vm, target))).toBe(100);
    runBlock(hub, 'ff.sound.setvolume', makeCtx(vm, target, { V: 33 }));
    expect(evaluateBlock(hub, 'ff.sound.volume', makeCtx(vm, target))).toBe(33);
  });
});

// ---------- ff.backdrop 背景 ----------

describe('ff.backdrop 背景', () => {
  it('背景颜色写入与读取', () => {
    const hub = makeHub();
    const vm = new MockVM();
    const target = new MockTarget('A');
    const stage = makeStageService(['a'], { width: 80, height: 80 });
    vm.services.set('stage', stage);
    runBlock(hub, 'ff.backdrop.setcolor', makeCtx(vm, target, { COLOR: '#123456' }));
    expect(evaluateBlock(hub, 'ff.backdrop.color', makeCtx(vm, target))).toBe('#123456');
  });

  it('无 stage 服务时读取返回空串、写入 no-op', () => {
    const hub = makeHub();
    const vm = new MockVM();
    const target = new MockTarget('A');
    expect(evaluateBlock(hub, 'ff.backdrop.color', makeCtx(vm, target))).toBe('');
    expect(() => runBlock(hub, 'ff.backdrop.setcolor', makeCtx(vm, target, { COLOR: '#000000' }))).not.toThrow();
  });
});

// ---------- ff.looks.ext 外观·扩展 ----------

describe('ff.looks.ext 外观·扩展', () => {
  it('说 N 秒后自动清空气泡', () => {
    const hub = makeHub();
    const vm = new MockVM();
    const target = new MockTarget('A');
    vm.clock = 0;
    const gen = runBlock(hub, 'ff.looks.ext.sayfor', makeCtx(vm, target, { TEXT: '嗨', SECONDS: 1 })) as Generator<
      void,
      void,
      unknown
    >;
    gen.next();
    expect(target.say).toEqual({ text: '嗨', kind: 'say' });
    vm.clock = 999;
    gen.next();
    expect(target.say).not.toBeNull();
    vm.clock = 1000;
    expect(gen.next().done).toBe(true);
    expect(target.say).toBeNull();
  });

  it('气泡被后续积木替换时不吞掉新内容', () => {
    const hub = makeHub();
    const vm = new MockVM();
    const target = new MockTarget('A');
    vm.clock = 0;
    const gen = runBlock(hub, 'ff.looks.ext.sayfor', makeCtx(vm, target, { TEXT: '旧', SECONDS: 1 })) as Generator<
      void,
      void,
      unknown
    >;
    gen.next();
    target.say = { text: '新', kind: 'say' };
    vm.clock = 1000;
    expect(gen.next().done).toBe(true);
    expect(target.say).toEqual({ text: '新', kind: 'say' });
  });
});
