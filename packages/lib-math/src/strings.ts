/**
 * 积木类「字符串与正则」（ff.string）：核心运算类之外的字符串工具与正则匹配。
 * 正则用 new RegExp 构造；非法模式 / 越界序号一律安静返回 false / ''，
 * 块实现绝不抛异常。「第 %I 个字符」「第 %I 段」均为 1 起；长度按 Unicode
 * 码点计数（中文/emoji 友好）。替换为字面量替换（from 不是正则），替换全部出现。
 */
import type { BlockClassDefinition, BlockContext } from '@failfish-studio/core';
import { toNumber, toString as valueToString } from '@failfish-studio/core';

function str(ctx: BlockContext, name: string): string {
  return valueToString(ctx.args[name] ?? '');
}

/** 整数序号兜底（NaN/Infinity → 0） */
function intArg(ctx: BlockContext, name: string): number {
  const n = toNumber(ctx.args[name] ?? 0);
  return Number.isFinite(n) ? Math.trunc(n) : 0;
}

/** 安全构造正则：非法模式返回 null（块内绝不抛） */
function safeRegex(pattern: string): RegExp | null {
  try {
    return new RegExp(pattern);
  } catch {
    return null;
  }
}

export const STRING_BLOCKS: BlockClassDefinition = {
  id: 'ff.string',
  label: '字符串与正则',
  color: '#ee7d16',
  order: 75,
  blocks: [
    {
      opcode: 'ff.string.length',
      shape: 'reporter',
      spec: '%S 的长度',
      inputs: { S: { name: 'S', type: 'string', default: '' } },
      evaluate: (ctx) => Array.from(str(ctx, 'S')).length,
    },
    {
      opcode: 'ff.string.upper',
      shape: 'reporter',
      spec: '%S 转为大写',
      inputs: { S: { name: 'S', type: 'string', default: '' } },
      evaluate: (ctx) => str(ctx, 'S').toUpperCase(),
    },
    {
      opcode: 'ff.string.lower',
      shape: 'reporter',
      spec: '%S 转为小写',
      inputs: { S: { name: 'S', type: 'string', default: '' } },
      evaluate: (ctx) => str(ctx, 'S').toLowerCase(),
    },
    {
      opcode: 'ff.string.join',
      shape: 'reporter',
      spec: '拼接 %A 和 %B',
      inputs: {
        A: { name: 'A', type: 'string', default: '' },
        B: { name: 'B', type: 'string', default: '' },
      },
      evaluate: (ctx) => str(ctx, 'A') + str(ctx, 'B'),
    },
    {
      opcode: 'ff.string.charat',
      shape: 'reporter',
      spec: '%S 的第 %I 个字符',
      inputs: {
        S: { name: 'S', type: 'string', default: '' },
        I: { name: 'I', type: 'number', default: 1 },
      },
      evaluate: (ctx) => {
        const chars = Array.from(str(ctx, 'S'));
        const i = intArg(ctx, 'I');
        if (i < 1 || i > chars.length) return '';
        return chars[i - 1] ?? '';
      },
    },
    {
      // 1 起位置；未找到返回 0
      opcode: 'ff.string.indexof',
      shape: 'reporter',
      spec: '%S 中 %SUB 的位置',
      inputs: {
        S: { name: 'S', type: 'string', default: '' },
        SUB: { name: 'SUB', type: 'string', default: '' },
      },
      evaluate: (ctx) => str(ctx, 'S').indexOf(str(ctx, 'SUB')) + 1,
    },
    {
      opcode: 'ff.string.replace',
      shape: 'reporter',
      spec: '把 %S 中的 %FROM 替换为 %TO',
      inputs: {
        S: { name: 'S', type: 'string', default: '' },
        FROM: { name: 'FROM', type: 'string', default: '' },
        TO: { name: 'TO', type: 'string', default: '' },
      },
      evaluate: (ctx) => {
        const s = str(ctx, 'S');
        const from = str(ctx, 'FROM');
        if (from === '') return s; // 空串拆分无意义，原样返回
        return s.split(from).join(str(ctx, 'TO'));
      },
    },
    {
      // %SEP 为空时整串视为一段
      opcode: 'ff.string.split',
      shape: 'reporter',
      spec: '用 %SEP 分割 %S 取第 %I 段',
      inputs: {
        SEP: { name: 'SEP', type: 'string', default: ',' },
        S: { name: 'S', type: 'string', default: '' },
        I: { name: 'I', type: 'number', default: 1 },
      },
      evaluate: (ctx) => {
        const s = str(ctx, 'S');
        const sep = str(ctx, 'SEP');
        const parts = sep === '' ? [s] : s.split(sep);
        const i = intArg(ctx, 'I');
        if (i < 1 || i > parts.length) return '';
        return parts[i - 1] ?? '';
      },
    },
    {
      opcode: 'ff.string.matches',
      shape: 'boolean',
      spec: '%S 匹配正则 %P 吗？',
      inputs: {
        S: { name: 'S', type: 'string', default: '' },
        P: { name: 'P', type: 'string', default: '' },
      },
      evaluate: (ctx) => {
        const re = safeRegex(str(ctx, 'P'));
        if (re === null) return false;
        try {
          return re.test(str(ctx, 'S'));
        } catch {
          return false;
        }
      },
    },
    {
      // G = 0 取整个匹配，1 起取分组；未命中 / 越界 / 非法模式返回 ''
      opcode: 'ff.string.regexgroup',
      shape: 'reporter',
      spec: '用 %P 校验 %S 并取第 %G 组',
      inputs: {
        P: { name: 'P', type: 'string', default: '' },
        S: { name: 'S', type: 'string', default: '' },
        G: { name: 'G', type: 'number', default: 0 },
      },
      evaluate: (ctx) => {
        const re = safeRegex(str(ctx, 'P'));
        if (re === null) return '';
        try {
          const m = re.exec(str(ctx, 'S'));
          if (m === null) return '';
          const g = intArg(ctx, 'G');
          if (g < 0 || g >= m.length) return '';
          return m[g] ?? '';
        } catch {
          return '';
        }
      },
    },
  ],
};
