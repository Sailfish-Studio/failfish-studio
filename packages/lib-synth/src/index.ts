/**
 * @failfish-studio/lib-synth —— 合成器类库（音符 / 音调 / 和弦 / 节奏 / 波形 / 音效）。
 *
 * 类库只 import core；发声能力经 VM 服务定位器的 'synth' 服务注入（契约见
 * services.ts：playTone / playNote → {stop, done} | null，编辑器与导出播放器
 * 均把 AudioEngine.playTone 桥接为该契约）。服务缺失时每 key 告警一次，
 * 积木安全 no-op（静默降级，不炸）。
 *
 * 音名频率数学（notes.ts）：A4 = 440，12 平均律，支持 #/b 与八度
 * （C4 → 261.63、C#4 = Db4）。
 */
import type { BlockClassDefinition, ModuleManifest, RegistryHub } from '@failfish-studio/core';
import { SYNTH_BLOCKS } from './synth';

export {
  SYNTH_BLOCKS,
  SYNTH_OPCODES,
  DEFAULT_TEMPO_BPM,
  tempoOf,
  waveOf,
} from './synth';
export {
  SYNTH_SERVICE_KEY,
  getSynthService,
  type SynthHandle,
  type SynthService,
  type SynthToneOptions,
  type SynthWaveform,
} from './services';
export {
  CONCERT_A4,
  A4_MIDI,
  midiToFrequency,
  noteFrequencyOf,
  noteToFrequency,
  parseNote,
  roundFrequency,
  type ParsedNote,
} from './notes';

export const LIB_ID = 'lib-synth';

export const LIB_MANIFEST: ModuleManifest = {
  id: LIB_ID,
  name: '合成器类库',
  version: '0.1.0',
  layer: 'library',
  depends: [],
  optional: true,
  permissions: [],
  load: 'static',
  source: 'builtin',
  description: '合成器：播放音符/音调/和弦，设定节奏与波形，音名转频率，预设音效。',
};

export const LIB_CLASSES: readonly BlockClassDefinition[] = [SYNTH_BLOCKS];

export function registerLibrary(hub: RegistryHub): void {
  hub.registerBuiltinLibrary(LIB_MANIFEST, LIB_CLASSES);
}
