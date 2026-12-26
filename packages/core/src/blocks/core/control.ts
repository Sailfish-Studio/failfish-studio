/**
 * 核心积木类「控制」（ff.control）。
 * 循环积木为生成器：`yield* ctx.runBranch(0)` 执行子栈，每轮迭代让步一帧；
 * 「跳出循环」通过 LoopBreakSignal 抛出并由循环积木捕获。
 */
import type { BlockClassDefinition, BlockContext } from '../types';
import {
  LoopBreakSignal,
  StopAllSignal,
  StopTargetSignal,
  StopThreadSignal,
} from '../../vm/sequencer';
import { toBool, toNumber } from '../../vm/values';
import type { Value } from '../../project/model';

/**
 * 循环体执行：LoopBreakSignal 在子栈内抛出后沿 yield* 委托链向上冒泡，
 * 由循环积木自身的 try/catch 捕获（最近一层循环）。
 * `runLoop(ctx, body)`：body 为单轮迭代；收到跳出信号时返回 true。
 */
function* runLoop(
  ctx: BlockContext,
  body: () => Generator<void, void, unknown>,
): Generator<void, boolean, unknown> {
  try {
    yield* body();
    return false;
  } catch (err) {
    if (err instanceof LoopBreakSignal) return true;
    throw err;
  }
}

/** 循环条件：优先重新求值输入槽（条件可能随迭代变化） */
function* loopCondition(ctx: BlockContext, name: string): Generator<void, Value, unknown> {
  if (ctx.evalInput) return yield* ctx.evalInput(name);
  return ctx.args[name] ?? false;
}

/** 解析 %TARGET 枚举（「自己」或编辑器填入的对象 id） */
export function resolveSelfTarget(ctx: BlockContext): string {
  const field = ctx.block.fields.TARGET;
  if (field === undefined || field === '' || field === '自己') return ctx.target.id;
  return field;
}

export const CONTROL_BLOCKS: BlockClassDefinition = {
  id: 'ff.control',
  label: '控制',
  color: '#e5931a',
  order: 20,
  blocks: [
    {
      opcode: 'ff.control.wait',
      shape: 'stack',
      spec: '等待 %SECONDS 秒',
      inputs: { SECONDS: { name: 'SECONDS', type: 'number', default: 1 } },
      run: function* (ctx) {
        const end = ctx.vm.now() + Math.max(0, toNumber(ctx.args.SECONDS)) * 1000;
        while (ctx.vm.now() < end) yield;
      },
    },
    {
      opcode: 'ff.control.repeat',
      shape: 'c',
      branches: 1,
      spec: '重复 %TIMES 次',
      inputs: { TIMES: { name: 'TIMES', type: 'number', default: 10 } },
      run: function* (ctx) {
        const times = Math.max(0, toNumber(ctx.args.TIMES));
        for (let i = 0; i < times; i++) {
          const broke = yield* runLoop(ctx, () => ctx.runBranch(0));
          if (broke) return;
          yield;
        }
      },
    },
    {
      opcode: 'ff.control.repeat.until',
      shape: 'c',
      branches: 1,
      spec: '重复直到 %CONDITION',
      inputs: { CONDITION: { name: 'CONDITION', type: 'boolean', default: false } },
      run: function* (ctx) {
        for (;;) {
          const condition = yield* loopCondition(ctx, 'CONDITION');
          if (toBool(condition)) return;
          const broke = yield* runLoop(ctx, () => ctx.runBranch(0));
          if (broke) return;
          yield;
        }
      },
    },
    {
      opcode: 'ff.control.forever',
      shape: 'c',
      branches: 1,
      spec: '无限重复',
      run: function* (ctx) {
        for (;;) {
          const broke = yield* runLoop(ctx, () => ctx.runBranch(0));
          if (broke) return;
          yield;
        }
      },
    },
    {
      opcode: 'ff.control.if',
      shape: 'c',
      branches: 1,
      spec: '如果 %CONDITION 那么',
      inputs: { CONDITION: { name: 'CONDITION', type: 'boolean', default: false } },
      run: function* (ctx) {
        if (toBool(ctx.args.CONDITION ?? false)) yield* ctx.runBranch(0);
      },
    },
    {
      opcode: 'ff.control.if.else',
      shape: 'c',
      branches: 2,
      spec: '如果 %CONDITION 那么…否则',
      inputs: { CONDITION: { name: 'CONDITION', type: 'boolean', default: false } },
      run: function* (ctx) {
        if (toBool(ctx.args.CONDITION ?? false)) yield* ctx.runBranch(0);
        else yield* ctx.runBranch(1);
      },
    },
    {
      opcode: 'ff.control.stop',
      shape: 'cap',
      terminal: true,
      spec: '停止 %STOP',
      inputs: {
        STOP: { name: 'STOP', type: 'enum', options: ['全部', '这个脚本', '这个对象'], default: '全部' },
      },
      run: (ctx) => {
        switch (ctx.block.fields.STOP ?? '全部') {
          case '这个脚本':
            throw new StopThreadSignal();
          case '这个对象':
            throw new StopTargetSignal();
          default:
            throw new StopAllSignal();
        }
      },
    },
    {
      opcode: 'ff.control.clone',
      shape: 'stack',
      spec: '克隆 %TARGET',
      inputs: { TARGET: { name: 'TARGET', type: 'enum', options: ['自己'], default: '自己' } },
      run: (ctx) => {
        ctx.vm.createCloneOf(resolveSelfTarget(ctx));
      },
    },
    {
      opcode: 'ff.control.deleteclone',
      shape: 'cap',
      terminal: true,
      spec: '删除这个克隆',
      run: (ctx) => {
        // 仅克隆可删，非克隆为 no-op（cap 语义：脚本到此结束）
        if (ctx.target.isClone) ctx.target.deleteSelf?.();
        throw new StopThreadSignal();
      },
    },
    {
      opcode: 'ff.control.break',
      shape: 'stack',
      spec: '跳出循环',
      run: () => {
        throw new LoopBreakSignal();
      },
    },
    {
      opcode: 'ff.control.comment',
      shape: 'stack',
      spec: '注释 %TEXT',
      inputs: { TEXT: { name: 'TEXT', type: 'string', default: '' } },
      run: () => {},
    },
  ],
};
