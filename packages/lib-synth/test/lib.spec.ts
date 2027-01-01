/**
 * lib-synth 规格：注册 / 音名频率数学（A4=440，12 平均律）/
 * 各积木块语义（音符·节奏·音调·和弦·波形·频率 reporter·音效）/
 * 服务缺失静默降级。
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
import {
  A4_MIDI,
  CONCERT_A4,
  DEFAULT_TEMPO_BPM,
  SYNTH_SERVICE_KEY,
  midiToFrequency,
  noteFrequencyOf,
  noteToFrequency,
  parseNote,
  roundFrequency,
} from '../src';
import { LIB_CLASSES, LIB_MANIFEST, registerLibrary } from '../src';
import type { SynthHandle, SynthService } from '../src';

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
  readonly services = new Map<string, unknown>();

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
  getService<T>(key: string): T | undefined {
    return this.services.get(key) as T | undefined;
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
  args: Record<string, Value> = {},
  fields: Record<string, string> = {},
): BlockContext {
  return {
    vm,
    target: new MockTarget(),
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

// ---------- 合成器服务替身（记录调用） ----------

interface ToneCall {
  kind: 'tone' | 'note';
  freq: number;
  ms?: number;
  beats?: number;
  tempoBpm?: number;
  type?: string;
  volume?: number;
}

function makeSynthService() {
  const calls: ToneCall[] = [];
  const stopped: number[] = [];
  const service: SynthService = {
    playTone: (freq, ms, opts) => {
      calls.push({ kind: 'tone', freq, ms, type: opts?.type, volume: opts?.volume });
      const handle: SynthHandle = {
        stop: () => {
          stopped.push(freq);
        },
        done: Promise.resolve(),
      };
      return handle;
    },
    playNote: (freq, beats, tempoBpm, opts) => {
      calls.push({ kind: 'note', freq, beats, tempoBpm, type: opts?.type, volume: opts?.volume });
      const handle: SynthHandle = {
        stop: () => {
          stopped.push(freq);
        },
        done: Promise.resolve(),
      };
      return handle;
    },
  };
  return { calls, stopped, service };
}

// ---------- 注册 ----------

describe('注册', () => {
  it('全部积木类与 7 个成员积木可解析，模块标记为已加载', () => {
    const hub = makeHub();
    for (const cls of LIB_CLASSES) {
      expect(hub.blockClasses.classExists(cls.id), cls.id).toBe(true);
      for (const block of cls.blocks) {
        const resolved = hub.blockClasses.resolveOpcode(block.opcode);
        expect(resolved, block.opcode).toBeDefined();
        expect(resolved?.classId).toBe(cls.id);
      }
    }
    expect(LIB_CLASSES[0]!.blocks).toHaveLength(7);
    expect(hub.modules.state(LIB_MANIFEST.id)).toBe('loaded');
    expect(hub.blockClasses.missingClasses()).toHaveLength(0);
  });
});

// ---------- 音名频率数学 ----------

describe('音名频率数学（A4=440，12 平均律）', () => {
  it('C4 → 261.63，A4 → 440（0.01 Hz 取整口径）', () => {
    expect(noteFrequencyOf('C4')).toBe(261.63);
    expect(noteFrequencyOf('A4')).toBe(440);
    expect(noteToFrequency('A4')).toBe(440);
  });

  it('A3 / A5 与八度单调性（每八度频率 ×2）', () => {
    expect(noteFrequencyOf('A3')).toBe(220);
    expect(noteFrequencyOf('A5')).toBe(880);
    let prev = 0;
    for (let octave = 0; octave <= 8; octave++) {
      const freq = noteToFrequency(`C${octave}`);
      expect(freq).not.toBeNull();
      expect(freq!).toBeGreaterThan(prev);
      prev = freq!;
    }
  });

  it('升降号：C#4 与 Db4 等值（均为 MIDI 61），支持 ♯/♭ 记号', () => {
    expect(parseNote('C#4')?.midi).toBe(61);
    expect(parseNote('Db4')?.midi).toBe(61);
    expect(parseNote('C♯4')?.midi).toBe(61);
    expect(parseNote('D♭4')?.midi).toBe(61);
    expect(noteFrequencyOf('C#4')).toBeCloseTo(277.18, 2);
    expect(noteToFrequency('F#5')).not.toBeNull();
  });

  it('大小写与空格容错；非法音名返回 null / 0', () => {
    expect(parseNote('c4')?.midi).toBe(60);
    expect(parseNote(' C4 ')?.midi).toBe(60);
    expect(parseNote('H4')).toBeNull();
    expect(parseNote('C')).toBeNull();
    expect(parseNote('C##4')).toBeNull();
    expect(parseNote('')).toBeNull();
    expect(noteToFrequency('X9')).toBeNull();
    expect(noteFrequencyOf('X9')).toBe(0);
    expect(noteFrequencyOf('X9', 440)).toBe(440); // 自定义兜底
  });

  it('midiToFrequency 与常量：A4_MIDI=69、CONCERT_A4=440', () => {
    expect(A4_MIDI).toBe(69);
    expect(CONCERT_A4).toBe(440);
    expect(midiToFrequency(60)).toBeCloseTo(261.6256, 3);
    expect(roundFrequency(midiToFrequency(60))).toBe(261.63);
  });
});

// ---------- 积木语义 ----------

describe('积木语义（经 synth 服务）', () => {
  it('「播放音符」：音名换频率，按当前节奏与波形调 playNote', () => {
    const hub = makeHub();
    const vm = new MockVM();
    const spy = makeSynthService();
    vm.services.set(SYNTH_SERVICE_KEY, spy.service);
    runBlock(hub, 'ff.synth.playnote', makeCtx(vm, { NOTE: 'C4', BEATS: 2 }));
    expect(spy.calls).toEqual([
      { kind: 'note', freq: 261.63, beats: 2, tempoBpm: DEFAULT_TEMPO_BPM, type: 'sine', volume: undefined },
    ]);
    // 改节奏与波形后再次播放：参数随之生效
    runBlock(hub, 'ff.synth.settempo', makeCtx(vm, { BPM: 180 }));
    runBlock(hub, 'ff.synth.setwaveform', makeCtx(vm, {}, { WAVE: '方波' }));
    runBlock(hub, 'ff.synth.playnote', makeCtx(vm, { NOTE: 'A4', BEATS: 1 }));
    expect(spy.calls[1]).toEqual({
      kind: 'note',
      freq: 440,
      beats: 1,
      tempoBpm: 180,
      type: 'square',
      volume: undefined,
    });
  });

  it('「播放音符」：拍数夹取非负，非法音名安静跳过', () => {
    const hub = makeHub();
    const vm = new MockVM();
    const spy = makeSynthService();
    vm.services.set(SYNTH_SERVICE_KEY, spy.service);
    runBlock(hub, 'ff.synth.playnote', makeCtx(vm, { NOTE: '不是音名', BEATS: 1 }));
    expect(spy.calls).toHaveLength(0);
    runBlock(hub, 'ff.synth.playnote', makeCtx(vm, { NOTE: 'C4', BEATS: -5 }));
    expect(spy.calls[0]!.beats).toBe(0);
  });

  it('「将节奏设为」夹取 1-1000 BPM，NaN 收敛默认值', () => {
    const hub = makeHub();
    const spy = makeSynthService();
    const vm = new MockVM();
    vm.services.set(SYNTH_SERVICE_KEY, spy.service);
    runBlock(hub, 'ff.synth.settempo', makeCtx(vm, { BPM: 5000 }));
    runBlock(hub, 'ff.synth.playnote', makeCtx(vm, { NOTE: 'A4', BEATS: 1 }));
    expect(spy.calls[0]!.tempoBpm).toBe(1000); // 越上限夹到 1000
    runBlock(hub, 'ff.synth.settempo', makeCtx(vm, { BPM: 0 }));
    runBlock(hub, 'ff.synth.playnote', makeCtx(vm, { NOTE: 'A4', BEATS: 1 }));
    expect(spy.calls[1]!.tempoBpm).toBe(1); // 越下限夹到 1
    const spy3 = makeSynthService();
    const vm3 = new MockVM();
    vm3.services.set(SYNTH_SERVICE_KEY, spy3.service);
    runBlock(hub, 'ff.synth.settempo', makeCtx(vm3, { BPM: Number.NaN }));
    runBlock(hub, 'ff.synth.playnote', makeCtx(vm3, { NOTE: 'A4', BEATS: 1 }));
    expect(spy3.calls[0]!.tempoBpm).toBe(DEFAULT_TEMPO_BPM); // NaN → 缺省 90
  });

  it('「播放音调」：频率/毫秒/波形直传 playTone', () => {
    const hub = makeHub();
    const vm = new MockVM();
    const spy = makeSynthService();
    vm.services.set(SYNTH_SERVICE_KEY, spy.service);
    runBlock(hub, 'ff.synth.playtone', makeCtx(vm, { FREQ: 330, MS: 250 }, { WAVE: '锯齿波' }));
    expect(spy.calls).toEqual([{ kind: 'tone', freq: 330, ms: 250, type: 'sawtooth', volume: undefined }]);
    runBlock(hub, 'ff.synth.playtone', makeCtx(vm, { FREQ: -10, MS: -100 }, { WAVE: '三角波' }));
    expect(spy.calls[1]).toEqual({ kind: 'tone', freq: 0, ms: 0, type: 'triangle', volume: undefined });
  });

  it('「播放和弦」：多音名同时发声（各 1 拍，当前节奏与波形）', () => {
    const hub = makeHub();
    const vm = new MockVM();
    const spy = makeSynthService();
    vm.services.set(SYNTH_SERVICE_KEY, spy.service);
    runBlock(hub, 'ff.synth.settempo', makeCtx(vm, { BPM: 120 }));
    runBlock(hub, 'ff.synth.setwaveform', makeCtx(vm, {}, { WAVE: '三角波' }));
    runBlock(hub, 'ff.synth.playchord', makeCtx(vm, { NOTES: 'C4 E4 G4' }));
    expect(spy.calls).toHaveLength(3);
    expect(spy.calls.map((c) => c.freq)).toEqual([261.63, 329.63, 392]);
    for (const call of spy.calls) {
      expect(call.kind).toBe('note');
      expect(call.beats).toBe(1);
      expect(call.tempoBpm).toBe(120);
      expect(call.type).toBe('triangle');
    }
  });

  it('「播放和弦」：顿号/逗号分隔与非法音名过滤；全非法时跳过', () => {
    const hub = makeHub();
    const vm = new MockVM();
    const spy = makeSynthService();
    vm.services.set(SYNTH_SERVICE_KEY, spy.service);
    runBlock(hub, 'ff.synth.playchord', makeCtx(vm, { NOTES: 'C4、E4，X9 G4' }));
    expect(spy.calls.map((c) => c.freq)).toEqual([261.63, 329.63, 392]);
    runBlock(hub, 'ff.synth.playchord', makeCtx(vm, { NOTES: 'XX YY' }));
    expect(spy.calls).toHaveLength(3);
  });

  it('「音符的频率」reporter：合法取整到 0.01，非法回 0', () => {
    const hub = makeHub();
    const vm = new MockVM();
    expect(evaluateBlock(hub, 'ff.synth.notefreq', makeCtx(vm, { NOTE: 'C4' }))).toBe(261.63);
    expect(evaluateBlock(hub, 'ff.synth.notefreq', makeCtx(vm, { NOTE: 'A4' }))).toBe(440);
    expect(evaluateBlock(hub, 'ff.synth.notefreq', makeCtx(vm, { NOTE: 'Bb3' }))).toBeCloseTo(233.08, 2);
    expect(evaluateBlock(hub, 'ff.synth.notefreq', makeCtx(vm, { NOTE: '?' }))).toBe(0);
  });

  it('「播放音效」：预设多段音调链式播放（fire-and-forget）', async () => {
    const hub = makeHub();
    const vm = new MockVM();
    const spy = makeSynthService();
    vm.services.set(SYNTH_SERVICE_KEY, spy.service);
    runBlock(hub, 'ff.synth.fx', makeCtx(vm, {}, { FX: '上升' }));
    // 链式：第一段立即播，done 兑现后播后续段
    expect(spy.calls).toHaveLength(1);
    await Promise.resolve();
    await Promise.resolve();
    expect(spy.calls.map((c) => c.freq)).toEqual([261.63, 523.25, 1046.5]);
    for (const call of spy.calls) {
      expect(call.kind).toBe('tone');
      expect(call.type).toBe('triangle');
    }
  });

  it('「播放音效」：单段预设（叮）与未知预设安全跳过', () => {
    const hub = makeHub();
    const vm = new MockVM();
    const spy = makeSynthService();
    vm.services.set(SYNTH_SERVICE_KEY, spy.service);
    runBlock(hub, 'ff.synth.fx', makeCtx(vm, {}, { FX: '叮' }));
    expect(spy.calls).toHaveLength(1);
    expect(spy.calls[0]!.type).toBe('sine');
    expect(() => runBlock(hub, 'ff.synth.fx', makeCtx(vm, {}, { FX: '不存在的' }))).not.toThrow();
    expect(spy.calls).toHaveLength(1);
  });
});

// ---------- 服务缺失降级 ----------

describe('服务缺失静默降级', () => {
  it('无 synth 服务时全部积木不抛异常、不调用任何东西', () => {
    const hub = makeHub();
    const vm = new MockVM(); // 不注入服务
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(() => runBlock(hub, 'ff.synth.playnote', makeCtx(vm, { NOTE: 'C4', BEATS: 1 }))).not.toThrow();
      expect(() => runBlock(hub, 'ff.synth.playtone', makeCtx(vm, { FREQ: 440, MS: 100 }, { WAVE: '正弦' }))).not.toThrow();
      expect(() => runBlock(hub, 'ff.synth.playchord', makeCtx(vm, { NOTES: 'C4 E4' }))).not.toThrow();
      expect(() => runBlock(hub, 'ff.synth.fx', makeCtx(vm, {}, { FX: '叮' }))).not.toThrow();
      expect(() => runBlock(hub, 'ff.synth.settempo', makeCtx(vm, { BPM: 120 }))).not.toThrow();
      expect(evaluateBlock(hub, 'ff.synth.notefreq', makeCtx(vm, { NOTE: 'C4' }))).toBe(261.63);
      // 每库每 key 只告警一次
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });

  it('服务抛异常时静默降级（返回 null 不炸）', () => {
    const hub = makeHub();
    const vm = new MockVM();
    vm.services.set(SYNTH_SERVICE_KEY, {
      playTone: () => {
        throw new Error('boom');
      },
      playNote: () => {
        throw new Error('boom');
      },
    });
    expect(() => runBlock(hub, 'ff.synth.playtone', makeCtx(vm, { FREQ: 440, MS: 100 }, { WAVE: '正弦' }))).not.toThrow();
    expect(() => runBlock(hub, 'ff.synth.playnote', makeCtx(vm, { NOTE: 'A4', BEATS: 1 }))).not.toThrow();
  });

  it('服务返回 null（无法播放）时不炸；句柄 done 可用', async () => {
    const hub = makeHub();
    const vm = new MockVM();
    const service: SynthService = {
      playTone: () => null,
      playNote: () => null,
    };
    vm.services.set(SYNTH_SERVICE_KEY, service);
    expect(() => runBlock(hub, 'ff.synth.playtone', makeCtx(vm, { FREQ: 440, MS: 100 }, { WAVE: '正弦' }))).not.toThrow();
    expect(() => runBlock(hub, 'ff.synth.fx', makeCtx(vm, {}, { FX: '叮' }))).not.toThrow();
    await expect(Promise.resolve()).resolves.toBeUndefined();
  });
});
