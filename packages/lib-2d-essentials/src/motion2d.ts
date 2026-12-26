/**
 * 积木类「移动扩展」（ff.motion2d）：继承核心「对象」类 ff.object（跨包继承），
 * 在其基础移动/旋转块之上补充方向移动、按秒滑行与边缘反弹。
 *
 * 方向角约定：标准数学角 —— 0° = +x（右），逆时针为正，单位度，与核心
 * 「旋转角度」一致。舞台坐标：中心原点、+x 右、+y 上。
 */
import type { BlockClassDefinition, BlockContext } from '@failfish-studio/core';
import { getStageService, stageSize, toFinite } from './services';

/** 无 stage 服务（或服务无 getCostumeSize）时的造型尺寸兜底 */
const DEFAULT_COSTUME_SIZE = 80;

const DEG2RAD = Math.PI / 180;

/** 造型尺寸（世界单位）：优先 stage 服务 getCostumeSize(target) */
function costumeSize(ctx: BlockContext): { width: number; height: number } {
  const stage = getStageService(ctx);
  const sizeAt = stage?.getCostumeSize;
  if (typeof sizeAt !== 'function') {
    return { width: DEFAULT_COSTUME_SIZE, height: DEFAULT_COSTUME_SIZE };
  }
  try {
    const size = sizeAt(ctx.target);
    if (size && Number.isFinite(size.width) && Number.isFinite(size.height)) {
      return { width: size.width, height: size.height };
    }
  } catch {
    // 兜底
  }
  return { width: DEFAULT_COSTUME_SIZE, height: DEFAULT_COSTUME_SIZE };
}

/** 角度归一到 (-180, 180] */
function normalizeAngle(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  const a = (((deg + 180) % 360) + 360) % 360 - 180;
  return a === -180 ? 180 : a;
}

export const MOTION2D_BLOCKS: BlockClassDefinition = {
  id: 'ff.motion2d',
  label: '移动扩展',
  color: '#3f79e8',
  extends: 'ff.object',
  order: 65,
  blocks: [
    {
      opcode: 'ff.motion2d.move',
      shape: 'stack',
      spec: '朝向 %DEG 方向移动 %STEPS 步',
      inputs: {
        DEG: { name: 'DEG', type: 'angle', default: 90 },
        STEPS: { name: 'STEPS', type: 'number', default: 10 },
      },
      run: (ctx) => {
        const rad = toFinite(ctx.args.DEG, 0) * DEG2RAD;
        const steps = toFinite(ctx.args.STEPS, 0);
        ctx.target.x += Math.cos(rad) * steps;
        ctx.target.y += Math.sin(rad) * steps;
      },
    },
    {
      // 生成器：起点记录，每帧按经过时间线性插值，yield 到期后精确落点
      opcode: 'ff.motion2d.glide',
      shape: 'stack',
      spec: '滑行到 x: %X y: %Y 用 %SECONDS 秒',
      inputs: {
        X: { name: 'X', type: 'number', default: 0 },
        Y: { name: 'Y', type: 'number', default: 0 },
        SECONDS: { name: 'SECONDS', type: 'number', default: 1 },
      },
      run: function* (ctx) {
        const x0 = ctx.target.x;
        const y0 = ctx.target.y;
        const x1 = toFinite(ctx.args.X, x0);
        const y1 = toFinite(ctx.args.Y, y0);
        const seconds = Math.max(0, toFinite(ctx.args.SECONDS, 0));
        if (seconds === 0) {
          ctx.target.x = x1;
          ctx.target.y = y1;
          return;
        }
        const durationMs = seconds * 1000;
        const start = ctx.vm.now();
        for (;;) {
          const now = ctx.vm.now();
          const t = Math.min(1, Math.max(0, (now - start) / durationMs));
          ctx.target.x = x0 + (x1 - x0) * t;
          ctx.target.y = y0 + (y1 - y0) * t;
          if (t >= 1) return;
          yield;
        }
      },
    },
    {
      // 反弹 = 越界回夹 + 镜像旋转：左右边缘翻转 x 速度分量（θ→180-θ），
      // 上下边缘翻转 y 速度分量（θ→-θ）；角落两轴各自生效。
      opcode: 'ff.motion2d.bounce',
      shape: 'stack',
      spec: '碰到边缘就反弹',
      run: (ctx) => {
        const size = costumeSize(ctx);
        const stage = stageSize(ctx);
        const limitX = stage.width / 2 - size.width / 2;
        const limitY = stage.height / 2 - size.height / 2;
        let flippedX = false;
        let flippedY = false;
        if (limitX >= 0) {
          if (ctx.target.x > limitX) {
            ctx.target.x = limitX;
            flippedX = true;
          } else if (ctx.target.x < -limitX) {
            ctx.target.x = -limitX;
            flippedX = true;
          }
        }
        if (limitY >= 0) {
          if (ctx.target.y > limitY) {
            ctx.target.y = limitY;
            flippedY = true;
          } else if (ctx.target.y < -limitY) {
            ctx.target.y = -limitY;
            flippedY = true;
          }
        }
        if (flippedX || flippedY) {
          let rotation = ctx.target.rotation;
          if (flippedX) rotation = 180 - rotation;
          if (flippedY) rotation = -rotation;
          ctx.target.rotation = normalizeAngle(rotation);
        }
      },
    },
  ],
};
