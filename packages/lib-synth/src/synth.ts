/**
 * 积木类「合成器」（ff.synth，#d65db1）：音符 / 音调 / 和弦 / 节奏 / 波形 / 音效。
 *
 * - 发声全部经 VM 服务定位器的 'synth' 服务（services.ts 契约：playTone /
 *   playNote → {stop, done} | null）；服务缺失时每 key 告警一次并安全 no-op。
 * - 音名 → 频率：notes.ts（A4=440，12 平均律，支持 #/b 与八度，如 C4→261.63）。
 * - 节奏与波形是「当前设置」，按 VM 隔离存放在本模块（WeakMap，同声音类库
 *   的本地音量兜底一个做法），供后续播放积木取用。
 * - 「播放音符/和弦/音调」不等待结束（fire-and-play）；「音效」为多段音调
 *   的内部链式播放（上一段 done 后播下一段，不阻塞脚本）。
 */
import type { BlockClassDefinition, BlockContext, Value, VMFacade } from '@failfish-studio/core';
import { toNumber } from '@failfish-studio/core';
import { midiToFrequency, noteFrequencyOf, parseNote, roundFrequency } from './notes';
import { getSynthService, type SynthHandle, type SynthWaveform } from './services';
import type { SynthService } from './services';

/** 缺省节奏（BPM） */
export const DEFAULT_TEMPO_BPM = 90;

/** 节奏夹取范围（BPM） */
const MIN_TEMPO_BPM = 1;
const MAX_TEMPO_BPM = 1000;

/** 波形下拉（中文标签 → SynthWaveform；面向用户文案中文） */
const WAVEFORM_OPTIONS: readonly { label: string; type: SynthWaveform }[] = [
  { label: '正弦', type: 'sine' },
  { label: '方波', type: 'square' },
  { label: '三角波', type: 'triangle' },
  { label: '锯齿波', type: 'sawtooth' },
];

const WAVE_LABELS: readonly string[] = WAVEFORM_OPTIONS.map((w) => w.label);

function waveTypeOf(label: string): SynthWaveform {
  return WAVEFORM_OPTIONS.find((w) => w.label === label)?.type ?? 'sine';
}

// ---------- 按 VM 隔离的合成器设置 ----------

interface SynthSettings {
  tempoBpm: number;
  waveLabel: string;
}

const settingsByVm = new WeakMap<VMFacade, SynthSettings>();

function settingsOf(ctx: BlockContext): SynthSettings {
  let s = settingsByVm.get(ctx.vm);
  if (s === undefined) {
    s = { tempoBpm: DEFAULT_TEMPO_BPM, waveLabel: '正弦' };
    settingsByVm.set(ctx.vm, s);
  }
  return s;
}

/** 当前节奏（BPM；测试用） */
export function tempoOf(ctx: BlockContext): number {
  return settingsOf(ctx).tempoBpm;
}

/** 当前波形（测试用） */
export function waveOf(ctx: BlockContext): SynthWaveform {
  return waveTypeOf(settingsOf(ctx).waveLabel);
}

// ---------- 数值/文本收敛 ----------

function toFinite(value: Value | undefined, fallback: number): number {
  const n = toNumber(value ?? 0);
  return Number.isFinite(n) ? n : fallback;
}

/** 输入文本（NOTE/和弦串）：Value → string */
function textOf(value: Value | undefined): string {
  return typeof value === 'string' ? value : String(value ?? '');
}

/** 播放句柄安全获取：服务/句柄缺失或异常时返回 null（静默降级） */
function safePlay(call: (svc: SynthService) => SynthHandle | null, ctx: BlockContext): SynthHandle | null {
  const svc = getSynthService(ctx);
  if (svc === undefined) return null;
  try {
    return call(svc);
  } catch {
    return null;
  }
}

// ---------- 音效预设（多段音调，内部链式播放） ----------

/** 单段音效：频率 / 时长 / 波形 */
interface FxSegment {
  readonly freq: number;
  readonly ms: number;
  readonly type: SynthWaveform;
}

const FX_OPTIONS: readonly string[] = ['跳跃', '叮', '上升', '滑落', '激光', '爆炸'];

const FX_PRESETS: Readonly<Record<string, readonly FxSegment[]>> = {
  跳跃: [
    { freq: 330, ms: 70, type: 'square' },
    { freq: 660, ms: 90, type: 'square' },
  ],
  叮: [{ freq: 1046.5, ms: 180, type: 'sine' }],
  上升: [
    { freq: 261.63, ms: 110, type: 'triangle' },
    { freq: 523.25, ms: 110, type: 'triangle' },
    { freq: 1046.5, ms: 130, type: 'triangle' },
  ],
  滑落: [
    { freq: 783.99, ms: 130, type: 'triangle' },
    { freq: 392, ms: 150, type: 'triangle' },
    { freq: 196, ms: 190, type: 'triangle' },
  ],
  激光: [
    { freq: 1200, ms: 80, type: 'sawtooth' },
    { freq: 400, ms: 120, type: 'sawtooth' },
  ],
  爆炸: [
    { freq: 150, ms: 80, type: 'sawtooth' },
    { freq: 80, ms: 300, type: 'sawtooth' },
  ],
};

// ---------- 积木类 ----------

export const SYNTH_BLOCKS: BlockClassDefinition = {
  id: 'ff.synth',
  label: '合成器',
  color: '#d65db1',
  order: 95,
  blocks: [
    {
      // 播放音符（音名 + 拍数）：频率按 12 平均律换算，时长按当前节奏
      opcode: 'ff.synth.playnote',
      shape: 'stack',
      spec: '播放音符 %NOTE %BEATS 拍',
      inputs: {
        NOTE: { name: 'NOTE', type: 'string', default: 'C4' },
        BEATS: { name: 'BEATS', type: 'number', default: 1 },
      },
      run: (ctx) => {
        const freq = noteFrequencyOf(textOf(ctx.args.NOTE).trim(), 0);
        if (freq <= 0) return; // 非法音名：安静跳过
        const beats = Math.max(0, toFinite(ctx.args.BEATS, 1));
        safePlay((svc) => svc.playNote(freq, beats, settingsOf(ctx).tempoBpm, { type: waveOf(ctx) }), ctx);
      },
    },
    {
      opcode: 'ff.synth.settempo',
      shape: 'stack',
      spec: '将节奏设为 %BPM BPM',
      inputs: { BPM: { name: 'BPM', type: 'number', default: DEFAULT_TEMPO_BPM } },
      run: (ctx) => {
        const bpm = Math.min(Math.max(toFinite(ctx.args.BPM, DEFAULT_TEMPO_BPM), MIN_TEMPO_BPM), MAX_TEMPO_BPM);
        settingsOf(ctx).tempoBpm = bpm;
      },
    },
    {
      // 播放音调（频率 + 毫秒 + 波形）
      opcode: 'ff.synth.playtone',
      shape: 'stack',
      spec: '用 %WAVE 波形播放音调 %FREQ 赫兹 %MS 毫秒',
      inputs: {
        WAVE: { name: 'WAVE', type: 'enum', options: WAVE_LABELS, default: '正弦' },
        FREQ: { name: 'FREQ', type: 'number', default: 440 },
        MS: { name: 'MS', type: 'number', default: 500 },
      },
      run: (ctx) => {
        const freq = Math.max(0, toFinite(ctx.args.FREQ, 440));
        const ms = Math.max(0, toFinite(ctx.args.MS, 500));
        const type = waveTypeOf(ctx.block.fields.WAVE ?? '正弦');
        safePlay((svc) => svc.playTone(freq, ms, { type }), ctx);
      },
    },
    {
      // 播放和弦：空格/顿号/逗号分隔的多个音名同时发声（各 1 拍，当前节奏与波形）
      opcode: 'ff.synth.playchord',
      shape: 'stack',
      spec: '播放和弦 %NOTES',
      inputs: { NOTES: { name: 'NOTES', type: 'string', default: 'C4 E4 G4' } },
      run: (ctx) => {
        const tokens = textOf(ctx.args.NOTES).split(/[\s,，、]+/).map((t) => t.trim()).filter((t) => t !== '');
        const freqs = tokens
          .map((token) => parseNote(token))
          .filter((p): p is { midi: number } => p !== null)
          .map((p) => roundFrequency(midiToFrequency(p.midi)));
        if (freqs.length === 0) return; // 无有效音名：安静跳过
        const tempo = settingsOf(ctx).tempoBpm;
        const type = waveOf(ctx);
        for (const freq of freqs) {
          safePlay((svc) => svc.playNote(freq, 1, tempo, { type }), ctx);
        }
      },
    },
    {
      opcode: 'ff.synth.setwaveform',
      shape: 'stack',
      spec: '将波形设为 %WAVE',
      inputs: { WAVE: { name: 'WAVE', type: 'enum', options: WAVE_LABELS, default: '正弦' } },
      run: (ctx) => {
        settingsOf(ctx).waveLabel = ctx.block.fields.WAVE ?? '正弦';
      },
    },
    {
      // 频率 reporter（音名 → 频率；非法音名回 0）
      opcode: 'ff.synth.notefreq',
      shape: 'reporter',
      spec: '音符 %NOTE 的频率',
      inputs: { NOTE: { name: 'NOTE', type: 'string', default: 'C4' } },
      evaluate: (ctx) => noteFrequencyOf(textOf(ctx.args.NOTE).trim(), 0),
    },
    {
      // 音效：预设多段音调链式播放（上一段结束播下一段，不阻塞脚本）
      opcode: 'ff.synth.fx',
      shape: 'stack',
      spec: '播放音效 %FX',
      inputs: { FX: { name: 'FX', type: 'enum', options: FX_OPTIONS, default: '叮' } },
      run: (ctx) => {
        const segments = FX_PRESETS[ctx.block.fields.FX ?? ''] ?? [];
        if (segments.length === 0) return;
        const playAt = (index: number): void => {
          const segment = segments[index];
          if (segment === undefined) return;
          const handle = safePlay((svc) => svc.playTone(segment.freq, segment.ms, { type: segment.type }), ctx);
          if (handle === null) return;
          handle.done.then(
            () => playAt(index + 1),
            () => playAt(index + 1),
          );
        };
        playAt(0);
      },
    },
  ],
};

/** 供测试/宿主核对的 opcode 清单 */
export const SYNTH_OPCODES: readonly string[] = SYNTH_BLOCKS.blocks.map((b) => b.opcode);
