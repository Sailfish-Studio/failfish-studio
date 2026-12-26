/**
 * 积木类「数学」（ff.math）：核心运算类（ff.operator）之外的数学扩展。
 * 幂/对数结果非有限（NaN / ±Infinity，如负数开对数）时按 0 兜底；
 * 块实现绝不抛异常。
 */
import type { BlockClassDefinition, BlockContext } from '@failfish-studio/core';
import { toNumber } from '@failfish-studio/core';

function num(ctx: BlockContext, name: string): number {
  const n = toNumber(ctx.args[name] ?? 0);
  return Number.isFinite(n) ? n : 0;
}

/** 非有限结果收敛为 0 */
function finiteOrZero(n: number): number {
  return Number.isFinite(n) ? n : 0;
}

export const MATH_EXTRA_BLOCKS: BlockClassDefinition = {
  id: 'ff.math',
  label: '数学',
  color: '#59c059',
  order: 65,
  blocks: [
    {
      opcode: 'ff.math.pow',
      shape: 'reporter',
      spec: '%X 的 %N 次方',
      inputs: {
        X: { name: 'X', type: 'number', default: 2 },
        N: { name: 'N', type: 'number', default: 2 },
      },
      evaluate: (ctx) => finiteOrZero(Math.pow(num(ctx, 'X'), num(ctx, 'N'))),
    },
    {
      // 自然对数（ln）；定义域外（≤0）结果非有限，按 0 兜底
      opcode: 'ff.math.log',
      shape: 'reporter',
      spec: '%X 的对数',
      inputs: { X: { name: 'X', type: 'number', default: Math.E } },
      evaluate: (ctx) => finiteOrZero(Math.log(num(ctx, 'X'))),
    },
    {
      opcode: 'ff.math.e',
      shape: 'reporter',
      spec: 'e',
      evaluate: () => Math.E,
    },
    {
      opcode: 'ff.math.toradians',
      shape: 'reporter',
      spec: '%DEG 的弧度',
      inputs: { DEG: { name: 'DEG', type: 'angle', default: 180 } },
      evaluate: (ctx) => (num(ctx, 'DEG') * Math.PI) / 180,
    },
    {
      opcode: 'ff.math.todegrees',
      shape: 'reporter',
      spec: '%RAD 的角度',
      inputs: { RAD: { name: 'RAD', type: 'number', default: Math.PI } },
      evaluate: (ctx) => (num(ctx, 'RAD') * 180) / Math.PI,
    },
    {
      opcode: 'ff.math.max',
      shape: 'reporter',
      spec: '%X 与 %Y 的最大值',
      inputs: {
        X: { name: 'X', type: 'number', default: 0 },
        Y: { name: 'Y', type: 'number', default: 0 },
      },
      evaluate: (ctx) => Math.max(num(ctx, 'X'), num(ctx, 'Y')),
    },
    {
      opcode: 'ff.math.min',
      shape: 'reporter',
      spec: '%X 与 %Y 的最小值',
      inputs: {
        X: { name: 'X', type: 'number', default: 0 },
        Y: { name: 'Y', type: 'number', default: 0 },
      },
      evaluate: (ctx) => Math.min(num(ctx, 'X'), num(ctx, 'Y')),
    },
    {
      // 上下限写反时自动交换（鲁棒夹取）
      opcode: 'ff.math.clamp',
      shape: 'reporter',
      spec: '将 %X 限制在 %MIN 和 %MAX 之间',
      inputs: {
        X: { name: 'X', type: 'number', default: 0 },
        MIN: { name: 'MIN', type: 'number', default: 0 },
        MAX: { name: 'MAX', type: 'number', default: 100 },
      },
      evaluate: (ctx) => {
        let min = num(ctx, 'MIN');
        let max = num(ctx, 'MAX');
        if (min > max) {
          const t = min;
          min = max;
          max = t;
        }
        return Math.min(Math.max(num(ctx, 'X'), min), max);
      },
    },
  ],
};
