/**
 * 积木类「向量」（ff.vector）：二维向量运算与沿向量移动。
 * 角度为标准数学角：0° = +x 方向，逆时针为正，单位度。
 */
import type { BlockClassDefinition, BlockContext } from '@failfish-studio/core';
import { toNumber } from '@failfish-studio/core';

/** 数值兜底：NaN / Infinity → 0（块实现绝不产生 NaN 状态） */
function num(ctx: BlockContext, name: string): number {
  const n = toNumber(ctx.args[name] ?? 0);
  return Number.isFinite(n) ? n : 0;
}

const RAD2DEG = 180 / Math.PI;

function vecInputs() {
  return {
    VX: { name: 'VX', type: 'number' as const, default: 0 },
    VY: { name: 'VY', type: 'number' as const, default: 0 },
  };
}

export const VECTOR_BLOCKS: BlockClassDefinition = {
  id: 'ff.vector',
  label: '向量',
  color: '#59c059',
  order: 60,
  blocks: [
    {
      opcode: 'ff.vector.length',
      shape: 'reporter',
      spec: '%VX 和 %VY 的长度',
      inputs: vecInputs(),
      evaluate: (ctx) => Math.hypot(num(ctx, 'VX'), num(ctx, 'VY')),
    },
    {
      opcode: 'ff.vector.dot',
      shape: 'reporter',
      spec: '点积 (%VX,%VY)·(%WX,%WY)',
      inputs: {
        ...vecInputs(),
        WX: { name: 'WX', type: 'number', default: 0 },
        WY: { name: 'WY', type: 'number', default: 0 },
      },
      evaluate: (ctx) => num(ctx, 'VX') * num(ctx, 'WX') + num(ctx, 'VY') * num(ctx, 'WY'),
    },
    {
      opcode: 'ff.vector.angle',
      shape: 'reporter',
      spec: '%VX 与 %VY 的角度',
      inputs: vecInputs(),
      evaluate: (ctx) => Math.atan2(num(ctx, 'VY'), num(ctx, 'VX')) * RAD2DEG,
    },
    {
      opcode: 'ff.vector.normx',
      shape: 'reporter',
      spec: '(%VX,%VY) 的归一化 x',
      inputs: vecInputs(),
      evaluate: (ctx) => {
        const len = Math.hypot(num(ctx, 'VX'), num(ctx, 'VY'));
        // 零向量无方向，安全返回 0
        return len === 0 ? 0 : num(ctx, 'VX') / len;
      },
    },
    {
      opcode: 'ff.vector.normy',
      shape: 'reporter',
      spec: '(%VX,%VY) 的归一化 y',
      inputs: vecInputs(),
      evaluate: (ctx) => {
        const len = Math.hypot(num(ctx, 'VX'), num(ctx, 'VY'));
        return len === 0 ? 0 : num(ctx, 'VY') / len;
      },
    },
    {
      opcode: 'ff.vector.lerp',
      shape: 'reporter',
      spec: '%A 和 %B 之间插值 %T',
      inputs: {
        A: { name: 'A', type: 'number', default: 0 },
        B: { name: 'B', type: 'number', default: 1 },
        T: { name: 'T', type: 'number', default: 0.5 },
      },
      evaluate: (ctx) => num(ctx, 'A') + (num(ctx, 'B') - num(ctx, 'A')) * num(ctx, 'T'),
    },
    {
      // 方向 = (VX,VY) 归一化；位移 = 方向 × STEPS。零向量安全跳过。
      opcode: 'ff.vector.move',
      shape: 'stack',
      spec: '沿向量 (%VX,%VY) 移动 %STEPS 步',
      inputs: {
        ...vecInputs(),
        STEPS: { name: 'STEPS', type: 'number', default: 10 },
      },
      run: (ctx) => {
        const vx = num(ctx, 'VX');
        const vy = num(ctx, 'VY');
        const len = Math.hypot(vx, vy);
        if (len === 0) return;
        const scale = num(ctx, 'STEPS') / len;
        ctx.target.x += vx * scale;
        ctx.target.y += vy * scale;
      },
    },
  ],
};
