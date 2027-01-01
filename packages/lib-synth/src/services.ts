/**
 * 'synth' 服务契约与安全访问层。
 *
 * 类库只允许 import core；发声能力（Web Audio 振荡器）由宿主经 VM 服务定位器
 * 注入：编辑器 editor-runtime 与导出播放器 runtime-boot 把 AudioEngine.playTone
 * 桥接成本契约（editor-runtime 同时提供 playNote 的拍长换算）。服务拿不到
 * （未注入 / SSR / 测试环境）时每 key console.warn 一次，之后积木安全 no-op。
 */
import type { BlockContext, VMFacade } from '@failfish-studio/core';

/** VM 服务定位器键 */
export const SYNTH_SERVICE_KEY = 'synth';

/** 波形（Web Audio OscillatorNode 类型子集） */
export type SynthWaveform = 'sine' | 'square' | 'triangle' | 'sawtooth';

/** 发声选项：波形与音量（0..1） */
export interface SynthToneOptions {
  /** 波形；缺省 'sine'（正弦） */
  type?: SynthWaveform;
  /** 音量 0..1；缺省由服务端决定（AudioEngine 侧为 0.5） */
  volume?: number;
}

/** 发声句柄：stop 幂等停止；done 在自然结束或被停止后兑现 */
export interface SynthHandle {
  stop(): void;
  done: Promise<void>;
}

/**
 * 'synth' 服务契约（宿主侧实现；精确签名，逐字）：
 *
 *   playTone(freq: number, ms: number, opts?: { type?: 'sine'|'square'|'triangle'|'sawtooth'; volume?: number }): { stop(): void; done: Promise<void> } | null
 *   playNote(freq: number, beats: number, tempoBpm: number, opts?: { type?: ...; volume?: number }): { stop(): void; done: Promise<void> } | null
 *
 * - playTone：以指定波形播放 freq 赫兹、ms 毫秒的单音；无法播放返回 null。
 * - playNote：以节奏 tempoBpm（BPM）播放 freq 赫兹、beats 拍的单音
 *   （时长 = beats × 60 / tempoBpm 秒）；无法播放返回 null。
 */
export interface SynthService {
  playTone(freq: number, ms: number, opts?: SynthToneOptions): SynthHandle | null;
  playNote(freq: number, beats: number, tempoBpm: number, opts?: SynthToneOptions): SynthHandle | null;
}

// ---------- VM 门面扩展（结构收窄，不用 any） ----------

interface VMRuntimeExtras {
  getService?(key: string): unknown;
  readonly services?: ReadonlyMap<string, unknown>;
}

const warned = new Set<string>();

function warnOnce(): void {
  if (warned.has(SYNTH_SERVICE_KEY)) return;
  warned.add(SYNTH_SERVICE_KEY);
  console.warn(`[lib-synth] 服务 "${SYNTH_SERVICE_KEY}" 不可用，相关积木将安全跳过`);
}

/** 查 'synth' 服务并做结构校验（满足 SynthService 契约才返回） */
export function getSynthService(ctx: BlockContext): SynthService | undefined {
  const vm = ctx.vm as VMFacade & VMRuntimeExtras;
  const raw =
    typeof vm.getService === 'function' ? vm.getService(SYNTH_SERVICE_KEY) : vm.services?.get(SYNTH_SERVICE_KEY);
  if (raw === undefined || raw === null) {
    warnOnce();
    return undefined;
  }
  const s = raw as Partial<SynthService>;
  if (typeof s.playTone !== 'function' || typeof s.playNote !== 'function') {
    warnOnce();
    return undefined;
  }
  return s as SynthService;
}
