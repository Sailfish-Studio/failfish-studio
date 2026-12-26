/**
 * 关键帧缓动与轨道采样。
 *
 * - easing 函数表：linear / 二次 easeIn·easeOut·easeInOut / spring 衰减振荡。
 *   所有函数把 [0,1] 映射到（spring 会过冲的）[0,1]，端点严格落在 0 与 1。
 * - sampleTrack(keys, t)：按 t 采样一条轨道的关键帧。
 *   区段 [a, b] 的插值使用「目标关键帧 b.easing」（缓动描述如何进入该帧）；
 *   省略字段取默认偏移（x/y/rotation → 0，scaleX/scaleY → 1）；
 *   t 在首帧之前 / 末帧之后按首末帧夹取。
 */
import type { BoneKeyframe, Easing } from './model';

/** spring 参数：衰减率与角频率（4π ≈ 两圈振荡，末值精确归 1） */
const SPRING_DECAY = 6;
const SPRING_OMEGA = Math.PI * 4;

const clamp01 = (t: number): number => (t < 0 ? 0 : t > 1 ? 1 : t);

const EASING_FUNCTIONS: Record<Easing, (t: number) => number> = {
  linear: (t) => t,
  // 二次缓入
  easeIn: (t) => t * t,
  // 二次缓出
  easeOut: (t) => t * (2 - t),
  // 二次缓入缓出
  easeInOut: (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2),
  // 衰减振荡：归一化使 spring(0)=0、spring(1)=1，中间围绕 1 过冲衰减
  spring: (t) => {
    const raw = 1 - Math.exp(-SPRING_DECAY * t) * Math.cos(SPRING_OMEGA * t);
    const norm = 1 - Math.exp(-SPRING_DECAY) * Math.cos(SPRING_OMEGA);
    return raw / norm;
  },
};

/** 应用缓动（t 自动夹取到 [0,1]） */
export function applyEasing(easing: Easing, t: number): number {
  const fn = EASING_FUNCTIONS[easing] ?? EASING_FUNCTIONS.linear;
  return fn(clamp01(t));
}

/** 采样结果：相对骨架默认 pose 的偏移（省略字段 = 默认） */
export interface TrackSample {
  x: number;
  y: number;
  rotation: number;
  scaleX: number;
  scaleY: number;
}

/** 空轨道的默认采样（无偏移） */
export const IDENTITY_SAMPLE: Readonly<TrackSample> = { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 };

const DEFAULTS: Readonly<Record<keyof TrackSample, number>> = {
  x: 0,
  y: 0,
  rotation: 0,
  scaleX: 1,
  scaleY: 1,
};

const FIELDS = ['x', 'y', 'rotation', 'scaleX', 'scaleY'] as const;

function sampleAtKey(key: BoneKeyframe): TrackSample {
  const out = { ...DEFAULTS };
  for (const f of FIELDS) {
    const v = key[f];
    if (typeof v === 'number' && Number.isFinite(v)) out[f] = v;
  }
  return out;
}

/**
 * 采样轨道在时刻 t（毫秒）的偏移。
 * 关键帧为空返回 IDENTITY_SAMPLE；t 超界按首末帧夹取。
 */
export function sampleTrack(keys: readonly BoneKeyframe[], t: number): TrackSample {
  if (keys.length === 0) return { ...IDENTITY_SAMPLE };
  const sorted = [...keys].sort((a, b) => a.t - b.t);
  const first = sorted[0]!;
  const last = sorted[sorted.length - 1]!;
  if (t <= first.t) return sampleAtKey(first);
  if (t >= last.t) return sampleAtKey(last);
  // 找到覆盖 t 的区段 [a, b]
  let bIndex = 1;
  while (bIndex < sorted.length - 1 && sorted[bIndex]!.t <= t) bIndex++;
  const a = sorted[bIndex - 1]!;
  const b = sorted[bIndex]!;
  if (b.t <= a.t) return sampleAtKey(b); // 同时刻关键帧（防除零）：取后一帧
  const u = applyEasing(b.easing, (t - a.t) / (b.t - a.t));
  const sa = sampleAtKey(a);
  const sb = sampleAtKey(b);
  const out = { ...DEFAULTS };
  for (const f of FIELDS) out[f] = sa[f] + (sb[f] - sa[f]) * u;
  return out;
}
