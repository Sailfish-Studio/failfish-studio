/**
 * 核心积木类「运算」（ff.operator）：全部为报告器/布尔。
 * 三角函数按 Scratch 语义使用角度制；mod 为向下取整取模（符号跟随除数，模 0 得 0）。
 */
import type { BlockClassDefinition, BlockContext } from '../types';
import { compareValues, equality, toBool, toNumber } from '../../vm/values';
import type { Value } from '../../project/model';

function num(ctx: BlockContext, name: string): number {
  return toNumber(ctx.args[name] ?? 0);
}

function raw(ctx: BlockContext, name: string): Value {
  return ctx.args[name] ?? 0;
}

function numInput(name: string) {
  return { name, type: 'number' as const };
}

function boolInput(name: string) {
  return { name, type: 'boolean' as const };
}

/** 向下取整取模：符号跟随除数；除数为 0 时返回 0 */
function flooredMod(a: number, b: number): number {
  if (b === 0) return 0;
  const r = a % b;
  if (r !== 0 && ((r < 0 && b > 0) || (r > 0 && b < 0))) return r + b;
  return r;
}

const degrees = (x: number): number => (x * Math.PI) / 180;

export const OPERATOR_BLOCKS: BlockClassDefinition = {
  id: 'ff.operator',
  label: '运算',
  color: '#59c059',
  order: 30,
  blocks: [
    {
      opcode: 'ff.operator.add',
      shape: 'reporter',
      spec: '(%A + %B)',
      inputs: { A: numInput('A'), B: numInput('B') },
      evaluate: (ctx) => num(ctx, 'A') + num(ctx, 'B'),
    },
    {
      opcode: 'ff.operator.sub',
      shape: 'reporter',
      spec: '(%A - %B)',
      inputs: { A: numInput('A'), B: numInput('B') },
      evaluate: (ctx) => num(ctx, 'A') - num(ctx, 'B'),
    },
    {
      opcode: 'ff.operator.mul',
      shape: 'reporter',
      spec: '(%A × %B)',
      inputs: { A: numInput('A'), B: numInput('B') },
      evaluate: (ctx) => num(ctx, 'A') * num(ctx, 'B'),
    },
    {
      opcode: 'ff.operator.div',
      shape: 'reporter',
      spec: '(%A ÷ %B)',
      inputs: { A: numInput('A'), B: numInput('B') },
      evaluate: (ctx) => num(ctx, 'A') / num(ctx, 'B'),
    },
    {
      opcode: 'ff.operator.mod',
      shape: 'reporter',
      spec: '(%A mod %B)',
      inputs: { A: numInput('A'), B: numInput('B') },
      evaluate: (ctx) => flooredMod(num(ctx, 'A'), num(ctx, 'B')),
    },
    {
      opcode: 'ff.operator.lt',
      shape: 'boolean',
      spec: '%A < %B',
      inputs: { A: numInput('A'), B: numInput('B') },
      evaluate: (ctx) => compareValues(raw(ctx, 'A'), raw(ctx, 'B')) < 0,
    },
    {
      opcode: 'ff.operator.gt',
      shape: 'boolean',
      spec: '%A > %B',
      inputs: { A: numInput('A'), B: numInput('B') },
      evaluate: (ctx) => compareValues(raw(ctx, 'A'), raw(ctx, 'B')) > 0,
    },
    {
      opcode: 'ff.operator.eq',
      shape: 'boolean',
      spec: '%A = %B',
      inputs: { A: numInput('A'), B: numInput('B') },
      evaluate: (ctx) => equality(raw(ctx, 'A'), raw(ctx, 'B')),
    },
    {
      opcode: 'ff.operator.and',
      shape: 'boolean',
      spec: '%A 与 %B',
      inputs: { A: boolInput('A'), B: boolInput('B') },
      evaluate: (ctx) => toBool(ctx.args.A ?? false) && toBool(ctx.args.B ?? false),
    },
    {
      opcode: 'ff.operator.or',
      shape: 'boolean',
      spec: '%A 或 %B',
      inputs: { A: boolInput('A'), B: boolInput('B') },
      evaluate: (ctx) => toBool(ctx.args.A ?? false) || toBool(ctx.args.B ?? false),
    },
    {
      opcode: 'ff.operator.not',
      shape: 'boolean',
      spec: '非 %A',
      inputs: { A: boolInput('A') },
      evaluate: (ctx) => !toBool(ctx.args.A ?? false),
    },
    {
      opcode: 'ff.operator.random',
      shape: 'reporter',
      spec: '在 %MIN 和 %MAX 之间的随机数',
      inputs: { MIN: numInput('MIN'), MAX: numInput('MAX') },
      evaluate: (ctx) => {
        let min = num(ctx, 'MIN');
        let max = num(ctx, 'MAX');
        if (Number.isNaN(min) || Number.isNaN(max)) return 0;
        if (min > max) {
          const t = min;
          min = max;
          max = t;
        }
        if (min === max) return min;
        // 双整数边界含端点（Scratch 语义），否则取区间内随机浮点
        if (Number.isInteger(min) && Number.isInteger(max)) {
          return Math.floor(Math.random() * (max - min + 1)) + min;
        }
        return Math.random() * (max - min) + min;
      },
    },
    {
      opcode: 'ff.operator.round',
      shape: 'reporter',
      spec: '将 %X %MODE 取整',
      inputs: {
        X: numInput('X'),
        MODE: { name: 'MODE', type: 'enum', options: ['四舍五入', '向上', '向下'], default: '四舍五入' },
      },
      evaluate: (ctx) => {
        const x = num(ctx, 'X');
        switch (ctx.block.fields.MODE ?? '四舍五入') {
          case '向上':
            return Math.ceil(x);
          case '向下':
            return Math.floor(x);
          default:
            return Math.round(x);
        }
      },
    },
    {
      opcode: 'ff.operator.pi',
      shape: 'reporter',
      spec: '圆周率',
      evaluate: () => Math.PI,
    },
    {
      opcode: 'ff.operator.abs',
      shape: 'reporter',
      spec: '%X 的绝对值',
      inputs: { X: numInput('X') },
      evaluate: (ctx) => Math.abs(num(ctx, 'X')),
    },
    {
      opcode: 'ff.operator.square',
      shape: 'reporter',
      spec: '%X 的平方',
      inputs: { X: numInput('X') },
      evaluate: (ctx) => {
        const x = num(ctx, 'X');
        return x * x;
      },
    },
    {
      opcode: 'ff.operator.sqrt',
      shape: 'reporter',
      spec: '%X 的平方根',
      inputs: { X: numInput('X') },
      evaluate: (ctx) => Math.sqrt(num(ctx, 'X')),
    },
    {
      opcode: 'ff.operator.sin',
      shape: 'reporter',
      spec: 'sin %X',
      inputs: { X: numInput('X') },
      evaluate: (ctx) => Math.sin(degrees(num(ctx, 'X'))),
    },
    {
      opcode: 'ff.operator.cos',
      shape: 'reporter',
      spec: 'cos %X',
      inputs: { X: numInput('X') },
      evaluate: (ctx) => Math.cos(degrees(num(ctx, 'X'))),
    },
    {
      opcode: 'ff.operator.tan',
      shape: 'reporter',
      spec: 'tan %X',
      inputs: { X: numInput('X') },
      evaluate: (ctx) => Math.tan(degrees(num(ctx, 'X'))),
    },
  ],
};
