/**
 * 音名 → 频率数学（12 平均律）。
 *
 * 约定：A4 = 440 Hz（音乐会音高）；MIDI 号 = (八度 + 1) × 12 + 半音，
 * 频率 = 440 × 2^((midi − 69) / 12)。音名支持大小写字母、升号（# / ♯）与
 * 降号（b / ♭），八度为非负整数（如 C4 → 261.63、A4 → 440、C#4 与 Db4 等值）。
 */
export const CONCERT_A4 = 440;

/** A4 的 MIDI 号（69） */
export const A4_MIDI = 69;

/** 音名 → 半音（C 大调自然音级） */
const LETTER_SEMITONE: Readonly<Record<string, number>> = {
  c: 0,
  d: 2,
  e: 4,
  f: 5,
  g: 7,
  a: 9,
  b: 11,
};

/** 音名模式：字母 + 可选升降号 + 八度数字（如 C4 / F#3 / Bb5 / g♯2） */
const NOTE_PATTERN = /^([a-gA-G])([#b♯♭]?)(\d+)$/;

/** 解析后的音名（MIDI 号） */
export interface ParsedNote {
  readonly midi: number;
}

/**
 * 解析科学音调记号（scientific pitch notation）为 MIDI 号；非法输入返回 null。
 * 例：C4 → 60、A4 → 69、C#4 / Db4 → 61。
 */
export function parseNote(note: string): ParsedNote | null {
  const m = NOTE_PATTERN.exec(note.trim());
  if (m === null) return null;
  const letter = m[1]!.toLowerCase();
  const semitone = LETTER_SEMITONE[letter];
  if (semitone === undefined) return null;
  let midi = semitone;
  switch (m[2]) {
    case '#':
    case '♯':
      midi += 1;
      break;
    case 'b':
    case '♭':
      midi -= 1;
      break;
    default:
      break;
  }
  const octave = Number(m[3]);
  if (!Number.isInteger(octave)) return null;
  return { midi: (octave + 1) * 12 + midi };
}

/** MIDI 号 → 频率（Hz；12 平均律，A4 = 440） */
export function midiToFrequency(midi: number): number {
  return CONCERT_A4 * Math.pow(2, (midi - A4_MIDI) / 12);
}

/**
 * 音名 → 频率（Hz，精确值）；非法音名返回 null。
 * 例：noteToFrequency('C4') ≈ 261.6256、noteToFrequency('A4') = 440。
 */
export function noteToFrequency(note: string): number | null {
  const parsed = parseNote(note);
  return parsed === null ? null : midiToFrequency(parsed.midi);
}

/** 频率取整到 0.01 Hz（报告器显示与传参口径一致，如 C4 → 261.63） */
export function roundFrequency(freq: number): number {
  return Math.round(freq * 100) / 100;
}

/**
 * 音名 → 频率（取整到 0.01 Hz）；非法音名返回 fallback（缺省 0）。
 * 供积木直接消费（报告器与播放共用同一口径）。
 */
export function noteFrequencyOf(note: string, fallback = 0): number {
  const freq = noteToFrequency(note);
  return freq === null ? fallback : roundFrequency(freq);
}
