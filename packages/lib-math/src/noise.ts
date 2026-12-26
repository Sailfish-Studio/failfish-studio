/**
 * 积木类「柏林噪声」（ff.noise）。
 *
 * 算法：Ken Perlin《Improved Noise: Reference Implementation》(SIGGRAPH 2002)
 * 的梯度噪声思路 —— 该参考实现以公有领域发布（"source code to the
 * implementation ... may be used for any purpose")，此处按其公式（置换表 + fade
 * 曲线 6t⁵-15t⁴+10t³ + 梯度点积 + 双线性插值）以 TypeScript 重写，并把固定
 * 置换表改为可种子化的洗牌表（mulberry32 驱动 Fisher–Yates）。
 *
 * - 输出约 [-1, 1]（随梯度集略有出入）；1D 为 2D 在 y=0 上的切片。
 * - 模块默认种子 0：未设种子时噪声也可复现；「用种子设置」块重建置换表。
 * - 「随机小数」与种子无关：等价 Scratch 的 0-1 均匀随机小数。
 */
import type { BlockClassDefinition, BlockContext } from '@failfish-studio/core';
import { toNumber } from '@failfish-studio/core';

// ---------- Perlin improved noise（置换表 + fade + 梯度） ----------

const TABLE_SIZE = 256;
/** 置换表加倍接尾（查表免取模，Perlin 参考实现技巧） */
let perm = new Uint8Array(0);

/** mulberry32：32 bit 种子的确定性 PRNG（→ [0,1)） */
function mulberry32(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 用种子重建置换表：0..255 洗牌后复制一份接尾 */
function reseed(seed: number): void {
  const p = new Uint8Array(TABLE_SIZE);
  for (let i = 0; i < TABLE_SIZE; i++) p[i] = i;
  const rand = mulberry32(seed);
  for (let i = TABLE_SIZE - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const t = p[i];
    p[i] = p[j];
    p[j] = t;
  }
  const doubled = new Uint8Array(TABLE_SIZE * 2);
  doubled.set(p, 0);
  doubled.set(p, TABLE_SIZE);
  perm = doubled;
}

/** 平滑插值曲线 6t⁵-15t⁴+10t³（Perlin fade：一阶二阶导在端点为 0） */
function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + t * (b - a);
}

/** 8 方向梯度（对角 + 轴向单位向量；hash 低 3 位选向） */
function grad2(hash: number, x: number, y: number): number {
  switch (hash & 7) {
    case 0:
      return x + y;
    case 1:
      return x - y;
    case 2:
      return -x + y;
    case 3:
      return -x - y;
    case 4:
      return x;
    case 5:
      return -x;
    case 6:
      return y;
    default:
      return -y;
  }
}

/** 2D 梯度噪声（约 [-1, 1]） */
export function perlin2(x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const gx = xi & 255;
  const gy = yi & 255;
  const u = fade(xf);
  const v = fade(yf);
  const aa = perm[perm[gx] + gy];
  const ba = perm[perm[gx + 1] + gy];
  const ab = perm[perm[gx] + gy + 1];
  const bb = perm[perm[gx + 1] + gy + 1];
  const x1 = lerp(grad2(aa, xf, yf), grad2(ba, xf - 1, yf), u);
  const x2 = lerp(grad2(ab, xf, yf - 1), grad2(bb, xf - 1, yf - 1), u);
  return lerp(x1, x2, v);
}

reseed(0); // 模块默认种子 0

// ---------- 积木 ----------

function num(ctx: BlockContext, name: string): number {
  const n = toNumber(ctx.args[name] ?? 0);
  return Number.isFinite(n) ? n : 0;
}

export const NOISE_BLOCKS: BlockClassDefinition = {
  id: 'ff.noise',
  label: '柏林噪声',
  color: '#ee7d16',
  order: 70,
  blocks: [
    {
      opcode: 'ff.noise.seed',
      shape: 'stack',
      spec: '用 %SEED 设置噪声种子',
      inputs: { SEED: { name: 'SEED', type: 'number', default: 0 } },
      run: (ctx) => {
        reseed(Math.trunc(num(ctx, 'SEED')));
      },
    },
    {
      opcode: 'ff.noise.value',
      shape: 'reporter',
      spec: '噪声 %X',
      inputs: { X: { name: 'X', type: 'number', default: 0 } },
      evaluate: (ctx) => perlin2(num(ctx, 'X'), 0),
    },
    {
      opcode: 'ff.noise.value2d',
      shape: 'reporter',
      spec: '噪声2D %X %Y',
      inputs: {
        X: { name: 'X', type: 'number', default: 0 },
        Y: { name: 'Y', type: 'number', default: 0 },
      },
      evaluate: (ctx) => perlin2(num(ctx, 'X'), num(ctx, 'Y')),
    },
    {
      opcode: 'ff.noise.random',
      shape: 'reporter',
      spec: '随机小数',
      evaluate: () => Math.random(),
    },
  ],
};
