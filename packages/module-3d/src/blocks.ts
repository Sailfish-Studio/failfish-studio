/**
 * 积木类「3D 对象」（ff.object3d）+ 运行时 effects 桥。
 *
 * 【v1 effects 桥设计】
 * mesh/light 是 CustomNode（props 由文档持有），而 TargetApi 不含 custom props ——
 * 积木无法直接改节点属性。v1 约定：运行时变换写进目标（RuntimeTarget）的
 * effects 命名空间，Renderer3D 每帧读取并叠加在文档 props 之上：
 *
 *   mesh:  3d:mesh:x / y / z        位置（世界单位）
 *          3d:mesh:rotx / roty / rotz   欧拉旋转（度）
 *          3d:mesh:scale            尺寸百分比（100 = 原始）
 *   light: 3d:light:intensity       强度（覆盖 props.intensity）
 *          3d:light:color           颜色（#rrggbb 打包为 24 位整数）
 *
 * effects 桥的读取路径：积木执行时经 ctx.vm 惰性绑定 VM 门面（bindVmFacade），
 * Renderer3D 通过 nodeEffectOf(nodeId, key) 读「本体目标」的最新值。
 * 该绑定为模块内状态，dispose() 时解绑；未运行任何积木时无覆盖值（用 props 静态值）。
 *
 * 目标解析约定：动态枚举（type 'enum' 无 options）的 %TARGET 槽存节点 id 或名称
 * （编辑器按工程填充名单，运行时按 id → nodeId → 名称 依次匹配本体目标）。
 */
import type { BlockClassDefinition, BlockContext, TargetApi, VMFacade } from '@failfish-studio/core';
import { toNumber } from '@failfish-studio/core';

/** mesh 运行时 effects 桥键（约定表见文件头） */
export const MESH_EFFECT_KEYS = {
  x: '3d:mesh:x',
  y: '3d:mesh:y',
  z: '3d:mesh:z',
  rotX: '3d:mesh:rotx',
  rotY: '3d:mesh:roty',
  rotZ: '3d:mesh:rotz',
  scale: '3d:mesh:scale',
} as const;

/** light 运行时 effects 桥键 */
export const LIGHT_EFFECT_KEYS = {
  intensity: '3d:light:intensity',
  color: '3d:light:color',
} as const;

let boundVm: VMFacade | null = null;

/** 积木执行时惰性绑定 VM 门面（Renderer3D 经此读取运行时 effects）。 */
export function bindVmFacade(vm: VMFacade): void {
  boundVm = vm;
}

/** 模块卸载 / 运行时销毁时解绑。 */
export function unbindVmFacade(): void {
  boundVm = null;
}

/**
 * 读取节点运行时 effects 值（取本体目标；未物化 / 未设置 / 无绑定返回 undefined）。
 * 克隆目标不参与 3D 覆盖（v1：3D 场景不克隆 mesh）。
 */
export function nodeEffectOf(nodeId: string, key: string): number | undefined {
  try {
    const target = boundVm?.targets().find((t) => !t.isClone && t.exists && t.nodeId === nodeId);
    if (target === undefined) return undefined;
    const value = target.effects[key];
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
  } catch {
    return undefined; // 读取失败按无覆盖处理，绝不影响渲染
  }
}

/** '#rrggbb' → 24 位整数（0xrrggbb）；非法输入返回白色 0xffffff。 */
export function hexColorToNumber(hex: string): number {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(typeof hex === 'string' ? hex.trim() : '');
  return m === null ? 0xffffff : Number.parseInt(m[1] ?? '', 16);
}

/** 24 位整数 → '#rrggbb'。 */
export function numberColorToHex(value: number): string {
  const n = Math.trunc(value) & 0xffffff;
  return `#${n.toString(16).padStart(6, '0')}`;
}

/** 按动态枚举值（节点 id 或名称）解析本体目标；找不到返回 null（积木安全 no-op）。 */
function resolveTarget(ctx: BlockContext, field: string): TargetApi | null {
  bindVmFacade(ctx.vm); // 惰性绑定：任何 object3d 积木执行都刷新 VM 门面
  const wanted = String(ctx.block.fields[field] ?? '').trim();
  if (wanted === '') return null;
  const targets = ctx.vm.targets();
  const byId = targets.find((t) => !t.isClone && t.exists && (t.id === wanted || t.nodeId === wanted));
  if (byId !== undefined) return byId;
  const byName = targets.find((t) => !t.isClone && t.exists && t.name === wanted);
  return byName ?? null;
}

const AXIS_OPTIONS: readonly string[] = ['x', 'y', 'z'];

export const OBJECT3D_BLOCKS: BlockClassDefinition = {
  id: 'ff.object3d',
  label: '3D 对象',
  color: '#3f79e8',
  order: 80,
  blocks: [
    {
      opcode: 'ff.object3d.mesh.moveTo',
      shape: 'stack',
      spec: '将网格 %TARGET 移动到 x %X y %Y z %Z',
      inputs: {
        TARGET: { name: 'TARGET', type: 'enum' },
        X: { name: 'X', type: 'number', default: 0 },
        Y: { name: 'Y', type: 'number', default: 0 },
        Z: { name: 'Z', type: 'number', default: 0 },
      },
      run: (ctx) => {
        const target = resolveTarget(ctx, 'TARGET');
        if (target === null) return;
        target.effects[MESH_EFFECT_KEYS.x] = toNumber(ctx.args.X ?? 0);
        target.effects[MESH_EFFECT_KEYS.y] = toNumber(ctx.args.Y ?? 0);
        target.effects[MESH_EFFECT_KEYS.z] = toNumber(ctx.args.Z ?? 0);
      },
    },
    {
      opcode: 'ff.object3d.mesh.rotate',
      shape: 'stack',
      spec: '将网格 %TARGET 绕 %AXIS 旋转 %DEG 度',
      inputs: {
        TARGET: { name: 'TARGET', type: 'enum' },
        AXIS: { name: 'AXIS', type: 'enum', options: AXIS_OPTIONS, default: 'y' },
        DEG: { name: 'DEG', type: 'angle', default: 15 },
      },
      run: (ctx) => {
        const target = resolveTarget(ctx, 'TARGET');
        if (target === null) return;
        const axis = String(ctx.block.fields.AXIS ?? 'y').toLowerCase();
        const deg = toNumber(ctx.args.DEG ?? 0);
        const key = axis === 'x' ? MESH_EFFECT_KEYS.rotX : axis === 'z' ? MESH_EFFECT_KEYS.rotZ : MESH_EFFECT_KEYS.rotY;
        target.effects[key] = deg;
      },
    },
    {
      opcode: 'ff.object3d.mesh.scale',
      shape: 'stack',
      spec: '将网格 %TARGET 放大 %PCT %',
      inputs: {
        TARGET: { name: 'TARGET', type: 'enum' },
        PCT: { name: 'PCT', type: 'number', default: 100 },
      },
      run: (ctx) => {
        const target = resolveTarget(ctx, 'TARGET');
        if (target === null) return;
        target.effects[MESH_EFFECT_KEYS.scale] = toNumber(ctx.args.PCT ?? 100);
      },
    },
    {
      opcode: 'ff.object3d.light.intensity',
      shape: 'stack',
      spec: '将灯光 %TARGET 强度设为 %V',
      inputs: {
        TARGET: { name: 'TARGET', type: 'enum' },
        V: { name: 'V', type: 'number', default: 1 },
      },
      run: (ctx) => {
        const target = resolveTarget(ctx, 'TARGET');
        if (target === null) return;
        target.effects[LIGHT_EFFECT_KEYS.intensity] = toNumber(ctx.args.V ?? 1);
      },
    },
    {
      opcode: 'ff.object3d.light.color',
      shape: 'stack',
      spec: '将灯光 %TARGET 颜色设为 %COLOR',
      inputs: {
        TARGET: { name: 'TARGET', type: 'enum' },
        COLOR: { name: 'COLOR', type: 'color', default: '#ffffff' },
      },
      run: (ctx) => {
        const target = resolveTarget(ctx, 'TARGET');
        if (target === null) return;
        const raw = ctx.args.COLOR;
        const hex = typeof raw === 'string' ? raw : '#ffffff';
        target.effects[LIGHT_EFFECT_KEYS.color] = hexColorToNumber(hex);
      },
    },
  ],
};
