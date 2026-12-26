/**
 * 核心积木类「对象」（ff.object）：对象基础变换与层级，全部读写走 TargetApi。
 * 「删除实例」：克隆直接删除；本体仅在运行时标记删除（exists=false，loadDoc 后恢复）。
 */
import type { BlockClassDefinition, BlockContext } from '../types';
import { StopThreadSignal } from '../../vm/sequencer';
import { toNumber } from '../../vm/values';

const TARGET_SELF = { name: 'TARGET', type: 'enum' as const, options: ['自己'], default: '自己' };

/** 解析 %TARGET 枚举（「自己」或编辑器填入的对象 id） */
function resolveTargetRef(ctx: BlockContext): string {
  const field = ctx.block.fields.TARGET;
  if (field === undefined || field === '' || field === '自己') return ctx.target.id;
  return field;
}

/** 设置父对象：拒绝自引用与父链成环 */
function setParent(ctx: BlockContext): void {
  const field = ctx.block.fields.TARGET ?? '无';
  if (field === '无') {
    ctx.target.parent = null;
    return;
  }
  const parentId = field === '自己' ? ctx.target.id : field;
  if (parentId === ctx.target.id) return; // 自引用
  const all = ctx.vm.targets();
  const seen = new Set<string>([ctx.target.id]);
  let cursor: string | null = parentId;
  while (cursor !== null) {
    if (seen.has(cursor)) return; // 会形成环
    seen.add(cursor);
    const node = all.find((t) => t.id === cursor);
    cursor = node?.parent ?? null;
  }
  ctx.target.parent = parentId;
}

function parentName(ctx: BlockContext): string {
  if (ctx.target.parent === null) return '';
  const parent = ctx.vm.targets().find((t) => t.id === ctx.target.parent);
  return parent?.name ?? '';
}

export const OBJECT_BLOCKS: BlockClassDefinition = {
  id: 'ff.object',
  label: '对象',
  color: '#3f79e8',
  order: 50,
  blocks: [
    {
      opcode: 'ff.object.moveto',
      shape: 'stack',
      spec: '移到 x: %X y: %Y',
      inputs: {
        X: { name: 'X', type: 'number', default: 0 },
        Y: { name: 'Y', type: 'number', default: 0 },
      },
      run: (ctx) => {
        ctx.target.x = toNumber(ctx.args.X ?? 0);
        ctx.target.y = toNumber(ctx.args.Y ?? 0);
      },
    },
    {
      opcode: 'ff.object.changex',
      shape: 'stack',
      spec: '将 x 增加 %DX',
      inputs: { DX: { name: 'DX', type: 'number', default: 10 } },
      run: (ctx) => {
        ctx.target.x += toNumber(ctx.args.DX ?? 0);
      },
    },
    {
      opcode: 'ff.object.changey',
      shape: 'stack',
      spec: '将 y 增加 %DY',
      inputs: { DY: { name: 'DY', type: 'number', default: 10 } },
      run: (ctx) => {
        ctx.target.y += toNumber(ctx.args.DY ?? 0);
      },
    },
    {
      opcode: 'ff.object.xpos',
      shape: 'reporter',
      spec: 'x 坐标',
      evaluate: (ctx) => ctx.target.x,
    },
    {
      opcode: 'ff.object.ypos',
      shape: 'reporter',
      spec: 'y 坐标',
      evaluate: (ctx) => ctx.target.y,
    },
    {
      opcode: 'ff.object.rotateto',
      shape: 'stack',
      spec: '旋转到 %DEG 度',
      inputs: { DEG: { name: 'DEG', type: 'number', default: 0 } },
      run: (ctx) => {
        ctx.target.rotation = toNumber(ctx.args.DEG ?? 0);
      },
    },
    {
      opcode: 'ff.object.rotate',
      shape: 'stack',
      spec: '旋转 %DEG 度',
      inputs: { DEG: { name: 'DEG', type: 'number', default: 15 } },
      run: (ctx) => {
        ctx.target.rotation += toNumber(ctx.args.DEG ?? 0);
      },
    },
    {
      opcode: 'ff.object.rotation',
      shape: 'reporter',
      spec: '旋转角度',
      evaluate: (ctx) => ctx.target.rotation,
    },
    {
      opcode: 'ff.object.setsize',
      shape: 'stack',
      spec: '设置大小为 %PCT %',
      inputs: { PCT: { name: 'PCT', type: 'number', default: 100 } },
      run: (ctx) => {
        ctx.target.size = toNumber(ctx.args.PCT ?? 100);
      },
    },
    {
      opcode: 'ff.object.size',
      shape: 'reporter',
      spec: '大小',
      evaluate: (ctx) => ctx.target.size,
    },
    {
      opcode: 'ff.object.show',
      shape: 'stack',
      spec: '显示',
      run: (ctx) => {
        ctx.target.visible = true;
      },
    },
    {
      opcode: 'ff.object.hide',
      shape: 'stack',
      spec: '隐藏',
      run: (ctx) => {
        ctx.target.visible = false;
      },
    },
    {
      opcode: 'ff.object.setparent',
      shape: 'stack',
      spec: '设置父对象为 %TARGET',
      inputs: {
        TARGET: { name: 'TARGET', type: 'enum', options: ['无', '自己'], default: '无' },
      },
      run: setParent,
    },
    {
      opcode: 'ff.object.parentname',
      shape: 'reporter',
      spec: '父对象名',
      evaluate: parentName,
    },
    {
      opcode: 'ff.object.create',
      shape: 'stack',
      spec: '创建 %TARGET 的实例',
      inputs: { TARGET: TARGET_SELF },
      run: (ctx) => {
        ctx.vm.createCloneOf(resolveTargetRef(ctx));
      },
    },
    {
      opcode: 'ff.object.delete',
      shape: 'cap',
      terminal: true,
      spec: '删除实例',
      run: (ctx) => {
        ctx.target.deleteSelf?.();
        throw new StopThreadSignal();
      },
    },
  ],
};
