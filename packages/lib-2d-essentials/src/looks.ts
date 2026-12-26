/**
 * 积木类「外观」（ff.looks）：说/思考气泡、造型切换、特效与图层。
 *
 * 造型名单说明：TargetApi 只暴露 costumeIndex 数字，不含 costumes 数据，
 * 造型名经 'stage' 服务的 costumeName(target, index) 逐个探测（index 越界返回
 * undefined 即名单末尾）。无服务时按编号语义兜底：
 * - 「切换造型到」把下拉值按 1 起的造型编号解释；
 * - 「下一造型」只递增（无法感知总数，渲染层按实际造型夹取）；
 * - 「造型名」回退返回编号（见各块注释）。
 */
import type { BlockClassDefinition, BlockContext } from '@failfish-studio/core';
import { isNumericValue, toNumber, toString as valueToString } from '@failfish-studio/core';
import { getStageService, toFinite } from './services';

/** 造型名单探测上限（防御服务忽略 index 参数只回当前名的情形） */
const COSTUME_SCAN_LIMIT = 256;

/** 造型名单：null = 无 stage 服务 / 服务不可用（或名单探测失败） */
function costumeNames(ctx: BlockContext): string[] | null {
  const stage = getStageService(ctx);
  const nameAt = stage?.costumeName;
  if (typeof nameAt !== 'function') return null;
  const names: string[] = [];
  for (let i = 0; i < COSTUME_SCAN_LIMIT; i++) {
    let name: string | undefined;
    try {
      name = nameAt(ctx.target, i);
    } catch {
      return names.length > 0 ? names : null;
    }
    if (name === undefined) break;
    names.push(name);
  }
  // 探到上限仍未终止：服务大概率忽略 index（只回当前名），放弃按名匹配
  if (names.length >= COSTUME_SCAN_LIMIT) return null;
  return names;
}

/** 图层极值（含自身） */
function extremeZIndex(ctx: BlockContext, pick: (a: number, b: number) => number): number {
  let z = ctx.target.zIndex;
  for (const t of ctx.vm.targets()) z = pick(z, t.zIndex);
  return z;
}

export const LOOKS_BLOCKS: BlockClassDefinition = {
  id: 'ff.looks',
  label: '外观',
  color: '#9966ff',
  order: 60,
  blocks: [
    {
      opcode: 'ff.looks.say',
      shape: 'stack',
      spec: '说 %TEXT',
      inputs: { TEXT: { name: 'TEXT', type: 'string', default: '你好！' } },
      run: (ctx) => {
        const text = valueToString(ctx.args.TEXT ?? '');
        // 空字符串视为清空气泡（Scratch 语义）
        ctx.target.say = text === '' ? null : { text, kind: 'say' };
      },
    },
    {
      opcode: 'ff.looks.think',
      shape: 'stack',
      spec: '思考 %TEXT',
      inputs: { TEXT: { name: 'TEXT', type: 'string', default: '嗯……' } },
      run: (ctx) => {
        const text = valueToString(ctx.args.TEXT ?? '');
        ctx.target.say = text === '' ? null : { text, kind: 'think' };
      },
    },
    {
      opcode: 'ff.looks.clearbubble',
      shape: 'stack',
      spec: '清空气泡',
      run: (ctx) => {
        ctx.target.say = null;
      },
    },
    {
      // 动态枚举约定：type 'enum' 且无 options —— 编辑器按目标节点 costumes
      // 名单填充下拉，运行时值存 block.fields.COSTUME（造型名）。
      opcode: 'ff.looks.switchcostume',
      shape: 'stack',
      spec: '切换造型到 %COSTUME',
      inputs: { COSTUME: { name: 'COSTUME', type: 'enum' } },
      run: (ctx) => {
        const wanted = (ctx.block.fields.COSTUME ?? '').trim();
        const names = costumeNames(ctx);
        if (names !== null && names.length > 0) {
          let idx = names.indexOf(wanted);
          if (idx < 0) idx = names.findIndex((n) => n.toLowerCase() === wanted.toLowerCase());
          if (idx >= 0) {
            ctx.target.costumeIndex = idx;
            return;
          }
        }
        // 无造型名单 / 按名未命中：按造型编号（1 起）兜底；再不行保持原造型
        if (wanted !== '' && isNumericValue(wanted)) {
          const n = Math.trunc(toNumber(wanted));
          const len = names?.length ?? 0;
          if (len > 0) {
            ctx.target.costumeIndex = ((n - 1) % len + len) % len; // 越界安全循环
          } else if (n >= 1) {
            ctx.target.costumeIndex = n - 1;
          }
        }
      },
    },
    {
      opcode: 'ff.looks.nextcostume',
      shape: 'stack',
      spec: '下一造型',
      run: (ctx) => {
        const names = costumeNames(ctx);
        if (names === null) {
          // 无造型名单：无法感知总数，仅递增（渲染层按实际造型夹取）
          ctx.target.costumeIndex += 1;
          return;
        }
        if (names.length === 0) return;
        ctx.target.costumeIndex = (ctx.target.costumeIndex + 1) % names.length;
      },
    },
    {
      // 无 stage 服务或服务无 costumeName 时，回退返回造型编号（字符串）
      opcode: 'ff.looks.costumename',
      shape: 'reporter',
      spec: '造型名',
      evaluate: (ctx) => {
        const stage = getStageService(ctx);
        const nameAt = stage?.costumeName;
        if (typeof nameAt === 'function') {
          try {
            const name = nameAt(ctx.target);
            if (name !== undefined && name !== '') return name;
          } catch {
            // 回落编号
          }
        }
        return String(ctx.target.costumeIndex + 1);
      },
    },
    {
      opcode: 'ff.looks.costumenumber',
      shape: 'reporter',
      spec: '造型编号',
      evaluate: (ctx) => ctx.target.costumeIndex + 1,
    },
    {
      opcode: 'ff.looks.seteffect',
      shape: 'stack',
      spec: '设置特效 %EFFECT 为 %VALUE',
      inputs: {
        EFFECT: { name: 'EFFECT', type: 'enum', options: ['透明度', '亮度'], default: '透明度' },
        VALUE: { name: 'VALUE', type: 'number', default: 0 },
      },
      run: (ctx) => {
        const raw = toFinite(ctx.args.VALUE, 0);
        const value = Math.min(Math.max(raw, 0), 100); // 夹取 0-100
        ctx.target.effects[ctx.block.fields.EFFECT === '亮度' ? 'brightness' : 'ghost'] = value;
      },
    },
    {
      opcode: 'ff.looks.cleareffects',
      shape: 'stack',
      spec: '清除全部特效',
      run: (ctx) => {
        for (const key of Object.keys(ctx.target.effects)) ctx.target.effects[key] = 0;
      },
    },
    {
      opcode: 'ff.looks.goforward',
      shape: 'stack',
      spec: '移到最前',
      run: (ctx) => {
        ctx.target.zIndex = extremeZIndex(ctx, Math.max) + 1;
      },
    },
    {
      opcode: 'ff.looks.gobackward',
      shape: 'stack',
      spec: '移到最后',
      run: (ctx) => {
        ctx.target.zIndex = extremeZIndex(ctx, Math.min) - 1;
      },
    },
    {
      opcode: 'ff.looks.changez',
      shape: 'stack',
      spec: '将图层改变 %N',
      inputs: { N: { name: 'N', type: 'number', default: 1 } },
      run: (ctx) => {
        ctx.target.zIndex += toFinite(ctx.args.N, 0);
      },
    },
  ],
};
