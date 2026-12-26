/**
 * 核心积木类「自定义」（ff.procedure）：自定义过程（procedures）。
 * - define 为隐藏 hat，mutation 携带 proccode/argNames/argIds/warp
 * - call 的参数输入槽按 argId 命名（block.inputs[argId] / block.literals[argId]），
 *   运行时经 ctx.thread.callProcedure 压入调用帧执行过程体
 * - argument reporter 从当前帧参数栈（按参数名）求值
 * - return / return.void 抛出 ProcedureReturnSignal，由最近调用帧捕获，
 *   有值时存入线程 returnValue
 */
import type { BlockClassDefinition } from '../types';
import { ProcedureReturnSignal } from '../../vm/sequencer';
import type { ProcedureMutation, Value } from '../../project/model';

/** 构造过程 mutation（defaults 以空字符串占位，调用时缺参再按数字解析回退） */
export function makeProcedureMutation(
  proccode: string,
  argNames: readonly string[],
  argIds: readonly string[],
  warp: boolean,
): ProcedureMutation {
  return {
    proccode,
    argNames: [...argNames],
    argIds: [...argIds],
    defaults: [...argIds].map(() => ''),
    warp,
  };
}

function parseDefault(raw: string | undefined): Value {
  if (raw === undefined || raw.trim() === '') return '';
  const n = Number(raw.trim());
  return Number.isNaN(n) ? raw : n;
}

export const PROCEDURE_BLOCKS: BlockClassDefinition = {
  id: 'ff.procedure',
  label: '自定义',
  color: '#ff6680',
  order: 60,
  blocks: [
    {
      opcode: 'procedures.define',
      shape: 'hat',
      hidden: true,
      spec: '定义 %PROC',
      inputs: { PROC: { name: 'PROC', type: 'string', default: '' } },
      run: () => {},
    },
    {
      opcode: 'procedures.call',
      shape: 'stack',
      spec: '调用 %PROC',
      inputs: { PROC: { name: 'PROC', type: 'string', default: '' } },
      run: function* (ctx) {
        const thread = ctx.thread;
        const mutation = ctx.block.mutation;
        if (!thread || !mutation) return;
        // 参数按 argIds 映射存入线程参数栈（输入槽以 argId 为键）
        const params: Record<string, Value> = {};
        for (let i = 0; i < mutation.argIds.length; i++) {
          const argId = mutation.argIds[i];
          params[argId] = ctx.args[argId] ?? parseDefault(mutation.defaults[i]);
        }
        yield* thread.callProcedure(mutation.proccode, params, mutation.warp, ctx.target.nodeId ?? '');
      },
    },
    {
      opcode: 'procedures.argument',
      shape: 'reporter',
      hidden: true,
      spec: '参数 %NAME',
      inputs: { NAME: { name: 'NAME', type: 'string', default: '' } },
      evaluate: (ctx) => ctx.thread?.getParamByName(ctx.block.fields.NAME ?? '') ?? 0,
    },
    {
      opcode: 'procedures.return',
      shape: 'cap',
      terminal: true,
      spec: '返回 %VALUE',
      inputs: { VALUE: { name: 'VALUE', type: 'any', default: '' } },
      run: (ctx) => {
        throw new ProcedureReturnSignal(ctx.args.VALUE ?? '', true);
      },
    },
    {
      opcode: 'procedures.return.void',
      shape: 'cap',
      terminal: true,
      spec: '返回',
      run: () => {
        throw new ProcedureReturnSignal(undefined, false);
      },
    },
  ],
};
