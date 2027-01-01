/**
 * 积木类「物理」（ff.physics，#4c97ff）：2D 刚体式速度积分。
 *
 * 【effects 桥设计（参照 module-3d 的 `3d:mesh:` 约定）】
 * 块执行只读写目标 effects 命名空间，不自行逐帧积分：
 *
 *   phys:on        物理开关（1 = 开启）
 *   phys:vx/vy     速度（单位/秒；+x 右、+y 上）
 *   phys:gravity   重力（单位/秒²，正数向下；缺省 900）
 *   phys:bounce    反弹百分比 0..100（缺省 0）
 *   phys:friction  摩擦百分比 0..100（每秒速度衰减；缺省 0）
 *
 * 每帧积分由宿主挂接的 'physics' 服务完成（services.ts 的 PhysicsService，
 * 纯积分器见 integrator.ts）：editor-runtime 与 packager runtime-boot 在帧循环
 * 里对 vm.targets() 逐目标 step。因此「开启物理 + 设速度/重力」后目标会在舞台
 * 上真实逐帧运动，HTML 导出（runtime-boot）同样生效。
 *
 * 「等待落地 / 等待碰到」为生成器块：每帧轮询谓词（位置 + effects 计算，
 * 不依赖服务存在），宿主积分推进位置后自然结束。
 */
import type { BlockClassDefinition, BlockContext, TargetApi, Value, VMFacade } from '@failfish-studio/core';
import { toNumber } from '@failfish-studio/core';
import { isAtFloor, type BodySize, type StageBounds } from './integrator';

/** 物理 effects 桥键（约定表见文件头） */
export const PHYS_EFFECT_KEYS = {
  on: 'phys:on',
  vx: 'phys:vx',
  vy: 'phys:vy',
  gravity: 'phys:gravity',
  bounce: 'phys:bounce',
  friction: 'phys:friction',
} as const;

/** 无 stage 服务（或服务无 getCostumeSize）时的造型尺寸兜底（与 lib-2d-essentials 一致） */
const DEFAULT_COSTUME_SIZE = 80;

/** 目标是否已开启物理（phys:on >= 0.5 视为开启） */
export function isPhysicsOn(target: TargetApi): boolean {
  return (target.effects[PHYS_EFFECT_KEYS.on] ?? 0) >= 0.5;
}

/** 读 effects 数值（缺省 / NaN 时回退 fallback） */
export function effectOf(target: TargetApi, key: string, fallback: number): number {
  const v = target.effects[key];
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return v;
}

/** args 数值收敛（NaN/Infinity → fallback；块实现绝不产生 NaN 状态） */
function toFinite(value: Value | undefined, fallback: number): number {
  const n = toNumber(value ?? 0);
  return Number.isFinite(n) ? n : fallback;
}

// ---------- 舞台/造型尺寸（VM 门面与 stage 服务结构收窄，不用 any） ----------

interface VMRuntimeExtras {
  getService?(key: string): unknown;
  readonly services?: ReadonlyMap<string, unknown>;
  readonly stageWidth?: number;
  readonly stageHeight?: number;
}

type VMWithExtras = VMFacade & VMRuntimeExtras;

interface StageSizeService {
  getCostumeSize?(target: TargetApi): { width: number; height: number };
}

/** 舞台逻辑尺寸（VirtualMachine.stageWidth/stageHeight；缺省 480×360 与核心一致） */
function stageBoundsOf(ctx: BlockContext): StageBounds {
  const vm = ctx.vm as VMWithExtras;
  return { width: vm.stageWidth ?? 480, height: vm.stageHeight ?? 360 };
}

/** 造型尺寸：优先 'stage' 服务 getCostumeSize(target)，缺省 80×80 */
function costumeSizeOf(ctx: BlockContext, target: TargetApi): BodySize {
  const vm = ctx.vm as VMWithExtras;
  const raw = typeof vm.getService === 'function' ? vm.getService('stage') : vm.services?.get('stage');
  const sizeAt = raw === undefined ? undefined : (raw as StageSizeService).getCostumeSize;
  if (typeof sizeAt !== 'function') return { width: DEFAULT_COSTUME_SIZE, height: DEFAULT_COSTUME_SIZE };
  try {
    const size = sizeAt(target);
    if (size !== null && typeof size === 'object' && Number.isFinite(size.width) && Number.isFinite(size.height)) {
      return { width: size.width, height: size.height };
    }
  } catch {
    // 兜底
  }
  return { width: DEFAULT_COSTUME_SIZE, height: DEFAULT_COSTUME_SIZE };
}

// ---------- 谓词（「已落地」「碰到」；纯位置 + effects 计算） ----------

/** 目标是否贴住舞台下缘（地板）——「等待落地」与「已落地？」的判据 */
export function isGrounded(ctx: BlockContext, target: TargetApi): boolean {
  return isAtFloor({ x: target.x, y: target.y }, stageBoundsOf(ctx), costumeSizeOf(ctx, target));
}

/** AABB 重叠判定（含恰好贴边） */
function aabbTouching(
  a: TargetApi,
  b: TargetApi,
  sa: BodySize,
  sb: BodySize,
): boolean {
  return (
    Math.abs(a.x - b.x) <= (sa.width + sb.width) / 2 &&
    Math.abs(a.y - b.y) <= (sa.height + sb.height) / 2
  );
}

/** 「任意」枚举值：与场上任一其他目标发生碰撞即真 */
const ANY_TARGET = '任意';

/** 是否碰到指定目标（TARGET 枚举值：'任意' / 对象名 / 对象 id；不含自己） */
export function isTouching(ctx: BlockContext, target: TargetApi, wanted: string): boolean {
  const selfSize = costumeSizeOf(ctx, target);
  for (const other of ctx.vm.targets()) {
    if (other === target || !other.exists) continue;
    if (wanted !== ANY_TARGET && other.id !== wanted && other.name !== wanted && other.nodeId !== wanted) continue;
    if (aabbTouching(target, other, selfSize, costumeSizeOf(ctx, other))) return true;
  }
  return false;
}

/**
 * 按 TARGET 枚举值解析具体目标（'任意' / 未找到返回 null——等待块据此提前结束）。
 * 匹配顺序与 sensing 一致：id → nodeId → 名称。
 */
function resolveNamedTarget(ctx: BlockContext, wanted: string): TargetApi | null {
  for (const t of ctx.vm.targets()) {
    if (t.id === wanted || t.nodeId === wanted || t.name === wanted) return t;
  }
  return null;
}

// ---------- 积木类 ----------

export const PHYSICS_BLOCKS: BlockClassDefinition = {
  id: 'ff.physics',
  label: '物理',
  color: '#4c97ff',
  order: 90,
  blocks: [
    {
      opcode: 'ff.physics.on',
      shape: 'stack',
      spec: '开启物理',
      run: (ctx) => {
        ctx.target.effects[PHYS_EFFECT_KEYS.on] = 1;
      },
    },
    {
      opcode: 'ff.physics.off',
      shape: 'stack',
      spec: '关闭物理',
      run: (ctx) => {
        ctx.target.effects[PHYS_EFFECT_KEYS.on] = 0;
      },
    },
    {
      opcode: 'ff.physics.setvx',
      shape: 'stack',
      spec: '将 x 速度设为 %V',
      inputs: { V: { name: 'V', type: 'number', default: 0 } },
      run: (ctx) => {
        ctx.target.effects[PHYS_EFFECT_KEYS.vx] = toFinite(ctx.args.V, 0);
      },
    },
    {
      opcode: 'ff.physics.setvy',
      shape: 'stack',
      spec: '将 y 速度设为 %V',
      inputs: { V: { name: 'V', type: 'number', default: 0 } },
      run: (ctx) => {
        ctx.target.effects[PHYS_EFFECT_KEYS.vy] = toFinite(ctx.args.V, 0);
      },
    },
    {
      opcode: 'ff.physics.changevx',
      shape: 'stack',
      spec: '将 x 速度改变 %DV',
      inputs: { DV: { name: 'DV', type: 'number', default: 10 } },
      run: (ctx) => {
        const base = effectOf(ctx.target, PHYS_EFFECT_KEYS.vx, 0);
        ctx.target.effects[PHYS_EFFECT_KEYS.vx] = base + toFinite(ctx.args.DV, 0);
      },
    },
    {
      opcode: 'ff.physics.changevy',
      shape: 'stack',
      spec: '将 y 速度改变 %DV',
      inputs: { DV: { name: 'DV', type: 'number', default: 10 } },
      run: (ctx) => {
        const base = effectOf(ctx.target, PHYS_EFFECT_KEYS.vy, 0);
        ctx.target.effects[PHYS_EFFECT_KEYS.vy] = base + toFinite(ctx.args.DV, 0);
      },
    },
    {
      opcode: 'ff.physics.setgravity',
      shape: 'stack',
      spec: '将重力设为 %G',
      inputs: { G: { name: 'G', type: 'number', default: 900 } },
      run: (ctx) => {
        ctx.target.effects[PHYS_EFFECT_KEYS.gravity] = toFinite(ctx.args.G, 900);
      },
    },
    {
      opcode: 'ff.physics.setbounce',
      shape: 'stack',
      spec: '将反弹设为 %B %',
      inputs: { B: { name: 'B', type: 'number', default: 0 } },
      run: (ctx) => {
        ctx.target.effects[PHYS_EFFECT_KEYS.bounce] = Math.min(Math.max(toFinite(ctx.args.B, 0), 0), 100);
      },
    },
    {
      opcode: 'ff.physics.setfriction',
      shape: 'stack',
      spec: '将摩擦设为 %F %',
      inputs: { F: { name: 'F', type: 'number', default: 0 } },
      run: (ctx) => {
        ctx.target.effects[PHYS_EFFECT_KEYS.friction] = Math.min(Math.max(toFinite(ctx.args.F, 0), 0), 100);
      },
    },
    {
      opcode: 'ff.physics.vx',
      shape: 'reporter',
      spec: 'x 速度',
      evaluate: (ctx) => effectOf(ctx.target, PHYS_EFFECT_KEYS.vx, 0),
    },
    {
      opcode: 'ff.physics.vy',
      shape: 'reporter',
      spec: 'y 速度',
      evaluate: (ctx) => effectOf(ctx.target, PHYS_EFFECT_KEYS.vy, 0),
    },
    {
      opcode: 'ff.physics.xpos',
      shape: 'reporter',
      spec: 'x 位置',
      evaluate: (ctx) => ctx.target.x,
    },
    {
      opcode: 'ff.physics.ypos',
      shape: 'reporter',
      spec: 'y 位置',
      evaluate: (ctx) => ctx.target.y,
    },
    {
      opcode: 'ff.physics.enabled',
      shape: 'boolean',
      spec: '开启物理？',
      evaluate: (ctx) => isPhysicsOn(ctx.target),
    },
    {
      opcode: 'ff.physics.landed',
      shape: 'boolean',
      spec: '已落地？',
      evaluate: (ctx) => isGrounded(ctx, ctx.target),
    },
    {
      // 动态枚举：'任意' + 编辑器按工程对象名单填充
      opcode: 'ff.physics.touching',
      shape: 'boolean',
      spec: '碰到 %TARGET？',
      inputs: { TARGET: { name: 'TARGET', type: 'enum', options: [ANY_TARGET], default: ANY_TARGET } },
      evaluate: (ctx) => isTouching(ctx, ctx.target, ctx.block.fields.TARGET ?? ANY_TARGET),
    },
    {
      // 生成器：每帧轮询贴地谓词；物理未开启（无从下落）立即返回避免线程空等
      opcode: 'ff.physics.waitlanded',
      shape: 'stack',
      spec: '等待落地',
      run: function* (ctx) {
        if (!isPhysicsOn(ctx.target)) return;
        while (!isGrounded(ctx, ctx.target)) yield;
      },
    },
    {
      // 生成器：每帧轮询碰撞；指定目标不存在时立即返回
      opcode: 'ff.physics.waittouch',
      shape: 'stack',
      spec: '等待碰到 %TARGET',
      inputs: { TARGET: { name: 'TARGET', type: 'enum', options: [ANY_TARGET], default: ANY_TARGET } },
      run: function* (ctx) {
        const wanted = ctx.block.fields.TARGET ?? ANY_TARGET;
        if (wanted !== ANY_TARGET && resolveNamedTarget(ctx, wanted) === null) return;
        while (!isTouching(ctx, ctx.target, wanted)) yield;
      },
    },
  ],
};

/** 供测试/宿主核对的 opcode 清单 */
export const PHYSICS_OPCODES: readonly string[] = PHYSICS_BLOCKS.blocks.map((b) => b.opcode);
