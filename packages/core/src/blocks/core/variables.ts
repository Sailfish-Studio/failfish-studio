/**
 * 核心积木类「变量与列表」（ff.variable）。
 * 变量选择存于 fields.VAR（变量 id），列表存于 fields.LIST（列表 id）；
 * 索引输入（%INDEX）可取枚举标签（fields.INDEX）或键入的数字（literals.INDEX），
 * 数字索引按四舍五入取整（Scratch 语义），越界为 no-op / 空值。
 */
import type { BlockClassDefinition, BlockContext } from '../types';
import { equality, toNumber } from '../../vm/values';
import type { Value } from '../../project/model';

type ListIndexResult =
  | { kind: 'all' }
  | { kind: 'index'; index: number }
  | { kind: 'none' };

function listId(ctx: BlockContext): string {
  return ctx.block.fields.LIST ?? '';
}

/** 复制-修改-写回（遵循 TargetApi 的只读列表视图） */
function mutateList(ctx: BlockContext, mutate: (arr: Value[]) => void): void {
  const id = listId(ctx);
  const current = ctx.target.getList(id);
  if (!current) return;
  const arr = [...current];
  mutate(arr);
  ctx.target.setList(id, arr);
}

function indexFromNumber(n: number, length: number): ListIndexResult {
  if (Number.isNaN(n)) return { kind: 'none' };
  const index = Math.round(n);
  if (index < 1 || index > length) return { kind: 'none' };
  return { kind: 'index', index };
}

/** 删除/替换/读取的项号解析（1 基） */
function resolveListIndex(ctx: BlockContext, length: number): ListIndexResult {
  const literal = ctx.args.INDEX;
  if (literal !== undefined) return indexFromNumber(toNumber(literal), length);
  const field = ctx.block.fields.INDEX;
  if (field !== undefined && field !== '') {
    if (field === '全部') return { kind: 'all' };
    if (field === '最后一项') return length === 0 ? { kind: 'none' } : { kind: 'index', index: length };
    if (field === '第 1 项') return length === 0 ? { kind: 'none' } : { kind: 'index', index: 1 };
    return indexFromNumber(toNumber(field), length);
  }
  return { kind: 'none' };
}

/** 插入位置解析（「最后一项」= 追加到末尾） */
function resolveInsertPosition(ctx: BlockContext, length: number): number | null {
  const literal = ctx.args.INDEX;
  if (literal !== undefined) {
    const n = toNumber(literal);
    if (Number.isNaN(n)) return null;
    const pos = Math.round(n);
    return pos >= 1 && pos <= length + 1 ? pos : null;
  }
  const field = ctx.block.fields.INDEX;
  if (field === '最后一项') return length + 1;
  if (field === '第 1 项') return 1;
  if (field !== undefined && field !== '') {
    const n = toNumber(field);
    if (Number.isNaN(n)) return null;
    const pos = Math.round(n);
    return pos >= 1 && pos <= length + 1 ? pos : null;
  }
  return null;
}

export const VARIABLE_BLOCKS: BlockClassDefinition = {
  id: 'ff.variable',
  label: '变量与列表',
  color: '#ee7d16',
  order: 40,
  blocks: [
    {
      opcode: 'ff.variable.set',
      shape: 'stack',
      spec: '将 %VAR 设为 %VALUE',
      inputs: {
        VAR: { name: 'VAR', type: 'variable' },
        VALUE: { name: 'VALUE', type: 'any', default: 0 },
      },
      run: (ctx) => {
        ctx.target.setVar(ctx.block.fields.VAR ?? '', ctx.args.VALUE ?? 0);
      },
    },
    {
      opcode: 'ff.variable.change',
      shape: 'stack',
      spec: '将 %VAR 增加 %VALUE',
      inputs: {
        VAR: { name: 'VAR', type: 'variable' },
        VALUE: { name: 'VALUE', type: 'any', default: 1 },
      },
      run: (ctx) => {
        const id = ctx.block.fields.VAR ?? '';
        const current = toNumber(ctx.target.getVar(id) ?? 0);
        ctx.target.setVar(id, current + toNumber(ctx.args.VALUE ?? 0));
      },
    },
    {
      opcode: 'ff.variable.read',
      shape: 'reporter',
      spec: '%VAR',
      inputs: {
        VAR: { name: 'VAR', type: 'variable' },
      },
      evaluate: (ctx) => ctx.target.getVar(ctx.block.fields.VAR ?? '') ?? 0,
    },
    // ---------- 列表 ----------
    {
      opcode: 'ff.variable.list.add',
      shape: 'stack',
      spec: '%LIST 添加 %ITEM',
      inputs: {
        LIST: { name: 'LIST', type: 'list' },
        ITEM: { name: 'ITEM', type: 'any', default: '' },
      },
      run: (ctx) => {
        mutateList(ctx, (arr) => {
          arr.push(ctx.args.ITEM ?? '');
        });
      },
    },
    {
      opcode: 'ff.variable.list.delete',
      shape: 'stack',
      spec: '删除 %LIST 的第 %INDEX 项',
      inputs: {
        LIST: { name: 'LIST', type: 'list' },
        INDEX: { name: 'INDEX', type: 'enum', options: ['第 1 项', '最后一项', '全部'], default: '第 1 项' },
      },
      run: (ctx) => {
        mutateList(ctx, (arr) => {
          const r = resolveListIndex(ctx, arr.length);
          if (r.kind === 'all') {
            arr.length = 0;
          } else if (r.kind === 'index') {
            arr.splice(r.index - 1, 1);
          }
        });
      },
    },
    {
      opcode: 'ff.variable.list.insert',
      shape: 'stack',
      spec: '把 %ITEM 插入到 %LIST 的第 %INDEX 项',
      inputs: {
        LIST: { name: 'LIST', type: 'list' },
        ITEM: { name: 'ITEM', type: 'any', default: '' },
        INDEX: { name: 'INDEX', type: 'enum', options: ['第 1 项', '最后一项'], default: '第 1 项' },
      },
      run: (ctx) => {
        mutateList(ctx, (arr) => {
          const pos = resolveInsertPosition(ctx, arr.length);
          if (pos !== null) arr.splice(pos - 1, 0, ctx.args.ITEM ?? '');
        });
      },
    },
    {
      opcode: 'ff.variable.list.replace',
      shape: 'stack',
      spec: '把 %LIST 的第 %INDEX 项替换为 %ITEM',
      inputs: {
        LIST: { name: 'LIST', type: 'list' },
        ITEM: { name: 'ITEM', type: 'any', default: '' },
        INDEX: { name: 'INDEX', type: 'enum', options: ['第 1 项', '最后一项'], default: '第 1 项' },
      },
      run: (ctx) => {
        mutateList(ctx, (arr) => {
          const r = resolveListIndex(ctx, arr.length);
          if (r.kind === 'index') arr[r.index - 1] = ctx.args.ITEM ?? '';
        });
      },
    },
    {
      opcode: 'ff.variable.list.item',
      shape: 'reporter',
      spec: '%LIST 的第 %INDEX 项',
      inputs: {
        LIST: { name: 'LIST', type: 'list' },
        INDEX: { name: 'INDEX', type: 'enum', options: ['第 1 项', '最后一项'], default: '第 1 项' },
      },
      evaluate: (ctx) => {
        const list = ctx.target.getList(listId(ctx));
        if (!list) return '';
        const r = resolveListIndex(ctx, list.length);
        return r.kind === 'index' ? (list[r.index - 1] ?? '') : '';
      },
    },
    {
      opcode: 'ff.variable.list.length',
      shape: 'reporter',
      spec: '%LIST 的长度',
      inputs: { LIST: { name: 'LIST', type: 'list' } },
      evaluate: (ctx) => ctx.target.getList(listId(ctx))?.length ?? 0,
    },
    {
      opcode: 'ff.variable.list.contains',
      shape: 'boolean',
      spec: '%LIST 包含 %ITEM ?',
      inputs: {
        LIST: { name: 'LIST', type: 'list' },
        ITEM: { name: 'ITEM', type: 'any', default: '' },
      },
      evaluate: (ctx) => {
        const list = ctx.target.getList(listId(ctx));
        if (!list) return false;
        const item = ctx.args.ITEM ?? '';
        return list.some((v) => equality(v, item));
      },
    },
  ],
};
