/**
 * VM 执行协议（sequencer）。
 *
 * 线程 = 目标（RuntimeTarget）+ 顶层脚本（Script）+ 调用帧栈（过程参数/warp 标记）。
 * 实际执行始终发生在唯一的链生成器（runChain）中；过程调用经生成器委托（yield*）嵌套，
 * 过程返回值信号在最近的调用层捕获。
 *
 * 逐块执行 def.run(ctx)：
 * - 返回 void → 立即下一块
 * - 返回 Promise → 线程挂起，Promise 完成后继续（拒绝时把异常注入回生成器）
 * - 返回 Generator → 手动驱动；yield = 暂停到下一帧
 *
 * 输入求值：literals 直接用；inputs 插槽递归调用 reporter 的 evaluate（可为 Promise，
 * 经「等待信号」向上冒泡，由 VM 驱动器 await 后把值沿 yield 链送回）。
 *
 * 防呆：单线程单帧内同步积木数上限（turbo / warp 内 500000，正常 1），防止空循环卡死。
 */
import type {
  BlockContext,
  BlockDefinition,
  BlockInputType,
  ThreadFacade,
  VMFacade,
} from '../blocks/types';
import type { BlockClassRegistry } from '../blocks/registry';
import type { Block, ProcedureMutation, Script, Value } from '../project/model';
import { newId } from '../project/ids';
import type { RuntimeTarget } from './target';

// ---------- 控制流信号 ----------

/** 跳出最近一层循环（由 repeat / repeat.until / forever 捕获） */
export class LoopBreakSignal {
  readonly __ffLoopBreak = true;
}

/** 停止全部（'ff.control.stop' 的「全部」；由 VM 捕获执行 stopAll） */
export class StopAllSignal {
  readonly __ffStopAll = true;
}

/** 停止当前脚本（当前线程结束） */
export class StopThreadSignal {
  readonly __ffStopThread = true;
}

/** 停止当前对象（该节点全部线程结束，含克隆） */
export class StopTargetSignal {
  readonly __ffStopTarget = true;
}

/** 过程返回（由 procedures.call 的调用帧捕获；hasValue 区分有值/无值返回） */
export class ProcedureReturnSignal {
  constructor(
    readonly value: Value | undefined = undefined,
    readonly hasValue = false,
  ) {}
}

// ---------- 等待信号（链生成器 → VM 驱动器） ----------

/** VM 驱动器可恢复的挂起信号：等待 Promise；withValue 时把结果沿 yield 链送回 */
export interface VMAwaitSignal {
  readonly kind: 'ff.vm.await';
  readonly promise: Promise<unknown>;
  readonly withValue: boolean;
}

export function isVMAwaitSignal(v: unknown): v is VMAwaitSignal {
  return typeof v === 'object' && v !== null && (v as { kind?: unknown }).kind === 'ff.vm.await';
}

function makeAwaitSignal(promise: Promise<unknown>, withValue: boolean): VMAwaitSignal {
  return { kind: 'ff.vm.await', promise, withValue };
}

/** 单调时钟（性能计时/预算用；VM 面向积木的 now() 是 Date.now） */
export function monoNow(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

// ---------- 宿主契约（由 VirtualMachine 实现） ----------

export interface ProcedureTarget {
  readonly script: Script;
  readonly startBlockId: string | null;
  readonly mutation: ProcedureMutation;
}

export interface SequencerHost {
  /** 供 BlockContext.vm 使用的 VM 门面 */
  readonly vm: VMFacade;
  readonly classRegistry: BlockClassRegistry;
  readonly turbo: boolean;
  now(): number;
  hasBreakpoint(blockId: string): boolean;
  noteMissingOpcode(opcode: string): void;
  warnMissingProcedure(proccode: string): void;
  findProcedure(proccode: string, preferNodeId: string): ProcedureTarget | undefined;
  /** 调试器指标：积木进入次数 / 耗时累计 */
  blockEntered(opcode: string): void;
  blockTime(opcode: string, since: number): void;
}

// ---------- 线程 ----------

export type ThreadStatus = 'yield' | 'promise' | 'breakpoint' | 'done';

export interface CallFrame {
  readonly params: Readonly<Record<string, Value>>;
  readonly paramsByName: Readonly<Record<string, Value>>;
  readonly warp: boolean;
}

/** 单线程一帧内同步积木数上限（防呆，防 while 真循环卡死） */
export const TURBO_SYNC_BLOCK_LIMIT = 500000;
export const NORMAL_SYNC_BLOCK_LIMIT = 1;

const ROOT_FRAME: CallFrame = { params: {}, paramsByName: {}, warp: false };

type ChainYield = VMAwaitSignal | undefined;
type ChainIterator = Generator<ChainYield, void, unknown>;
type ValueIterator = Generator<ChainYield, Value, unknown>;

export class Thread {
  readonly id = newId('thrd');
  readonly host: SequencerHost;
  readonly target: RuntimeTarget;
  readonly topScript: Script;
  readonly iterator: ChainIterator;
  status: ThreadStatus = 'yield';
  /** 本帧内已执行的同步积木数（每帧由 VM 重置） */
  blockCount = 0;
  /** warp 过程嵌套深度（>0 时不逐帧让步，由 VM 按预算强制让步） */
  warpDepth = 0;
  /** 调试器单步放行标记（跳过当前断点积木） */
  breakpointPass = false;
  returnValue: Value | undefined = undefined;
  frames: CallFrame[] = [];
  private resumeValue: unknown = undefined;
  private pendingThrow: { readonly err: unknown } | null = null;
  private facade: ThreadFacade | null = null;

  constructor(host: SequencerHost, target: RuntimeTarget, script: Script, startBlockId: string) {
    this.host = host;
    this.target = target;
    this.topScript = script;
    this.iterator = runChain(this, ROOT_FRAME, script, startBlockId);
  }

  get alive(): boolean { return this.status !== 'done'; }

  /** 当前防呆上限：warp / turbo 内 500000，正常 1 */
  currentCap(): number {
    return this.warpDepth > 0 || this.host.turbo ? TURBO_SYNC_BLOCK_LIMIT : NORMAL_SYNC_BLOCK_LIMIT;
  }

  takeResumeValue(): unknown {
    const v = this.resumeValue;
    this.resumeValue = undefined;
    return v;
  }

  /** Promise 完成后恢复（仅活跃线程有效） */
  offerResume(value: unknown): void {
    if (!this.alive) return;
    this.resumeValue = value;
    this.status = 'yield';
  }

  /** Promise 拒绝：把异常注入回生成器（下一次驱动时抛出） */
  offerThrow(err: unknown): void {
    if (!this.alive) return;
    this.pendingThrow = { err };
    this.status = 'yield';
  }

  takePendingThrow(): { readonly err: unknown } | null {
    const t = this.pendingThrow;
    this.pendingThrow = null;
    return t;
  }

  /** 暴露给 BlockContext.thread 的门面 */
  asFacade(): ThreadFacade {
    if (this.facade === null) {
      const thread = this;
      this.facade = {
        // 类型按公共契约声明为 yield void；内部等待信号在运行时透传（见文件头说明）
        callProcedure: (proccode, params, warp, preferNodeId) =>
          thread.callProcedureGen(proccode, params, warp, preferNodeId) as unknown as Generator<void, void, unknown>,
        getParam: (argId) => thread.getParam(argId),
        getParamByName: (name) => thread.getParamByName(name),
        get returnValue() { return thread.returnValue; },
        get inWarp() { return thread.warpDepth > 0; },
      };
    }
    return this.facade;
  }

  getParam(argId: string): Value | undefined {
    return this.frames.length > 0 ? this.frames[this.frames.length - 1].params[argId] : undefined;
  }

  getParamByName(name: string): Value | undefined {
    return this.frames.length > 0 ? this.frames[this.frames.length - 1].paramsByName[name] : undefined;
  }

  /** 压入调用帧并执行过程体（procedures.call 的 run 经 ThreadFacade 间接触发） */
  private *callProcedureGen(
    proccode: string,
    params: Record<string, Value>,
    warp: boolean,
    preferNodeId: string,
  ): ChainIterator {
    const found = this.host.findProcedure(proccode, preferNodeId);
    if (!found) {
      this.host.warnMissingProcedure(proccode);
      return;
    }
    const byId: Record<string, Value> = {};
    const byName: Record<string, Value> = {};
    for (let i = 0; i < found.mutation.argIds.length; i++) {
      const argId = found.mutation.argIds[i];
      const argName = found.mutation.argNames[i] ?? argId;
      const value = params[argId] ?? parseProcedureDefault(found.mutation.defaults[i]);
      byId[argId] = value;
      byName[argName] = value;
    }
    const frame: CallFrame = { params: byId, paramsByName: byName, warp };
    if (warp) this.warpDepth++;
    this.frames.push(frame);
    try {
      yield* runChain(this, frame, found.script, found.startBlockId);
    } catch (err) {
      if (err instanceof ProcedureReturnSignal) {
        if (err.hasValue) this.returnValue = err.value;
        return;
      }
      throw err;
    } finally {
      this.frames.pop();
      if (warp) this.warpDepth--;
    }
  }
}

function parseProcedureDefault(raw: string | undefined): Value {
  if (raw === undefined || raw.trim() === '') return '';
  const n = Number(raw.trim());
  return Number.isNaN(n) ? raw : n;
}

// ---------- 链执行 ----------

/**
 * 从 startBlockId 起沿 next 链逐块执行。
 * yield undefined = 暂停到下一帧；yield VMAwaitSignal = 等待 Promise。
 */
function* runChain(
  thread: Thread,
  frame: CallFrame,
  script: Script,
  startBlockId: string | null,
): ChainIterator {
  let cursor = startBlockId;
  while (cursor !== null && thread.alive) {
    if (!thread.target.exists) return; // 目标已被删除：安静结束
    const block = script.blocks[cursor];
    if (!block) return;
    const host = thread.host;
    // 断点：执行到断点积木时挂起该线程，等待调试器 stepOnce 放行
    if (host.hasBreakpoint(block.id) && !thread.breakpointPass) {
      thread.status = 'breakpoint';
      yield;
      thread.breakpointPass = false;
      thread.status = 'yield';
      if (!thread.alive) return;
    }
    const resolved = host.classRegistry.resolveOpcode(block.opcode);
    if (!resolved) {
      // opcode 解析失败：记录并警告一次，线程安静终止（不崩溃）
      host.noteMissingOpcode(block.opcode);
      return;
    }
    const def = resolved.def;
    thread.blockCount++;
    host.blockEntered(block.opcode);
    // 输入求值（报告器可为 Promise → 等待信号）
    const args = yield* evalInputs(thread, frame, script, block);
    applyInputDefaults(def, args);
    const ctx = makeContext(thread, frame, script, block, args);
    // 执行：void → 立即下一块；Promise → 等待；Generator → 手动驱动
    const t0 = monoNow();
    let result: ReturnType<NonNullable<BlockDefinition['run']>>;
    try {
      result = def.run ? def.run(ctx) : undefined;
    } finally {
      host.blockTime(block.opcode, t0);
    }
    if (isPromiseLike(result)) {
      yield makeAwaitSignal(result as Promise<void>, false);
    } else if (isGeneratorLike(result)) {
      const gen = result as Generator<unknown, void, unknown>;
      const t1 = monoNow();
      let r: IteratorResult<unknown, void> = gen.next();
      host.blockTime(block.opcode, t1);
      while (!r.done) {
        // 块生成器的 yield 原样上抛（含内部等待信号），恢复值原样下传
        const sent: unknown = yield r.value as ChainYield;
        const t2 = monoNow();
        try {
          r = gen.next(sent);
        } finally {
          host.blockTime(block.opcode, t2);
        }
      }
    }
    // 帧内同步积木数防呆上限：达到上限即让步到下一帧
    if (thread.blockCount >= thread.currentCap()) yield;
    cursor = block.next;
  }
}

/** 输入求值：literals 直接用；inputs 插槽递归求值报告器 */
function* evalInputs(
  thread: Thread,
  frame: CallFrame,
  script: Script,
  block: Block,
): Generator<ChainYield, Record<string, Value>, unknown> {
  const args: Record<string, Value> = {};
  for (const [name, value] of Object.entries(block.literals)) {
    args[name] = value;
  }
  for (const [name, inputId] of Object.entries(block.inputs)) {
    if (inputId === null) continue;
    args[name] = yield* evalReporter(thread, frame, script, inputId);
  }
  return args;
}

/** 报告器求值（可递归、可异步） */
function* evalReporter(
  thread: Thread,
  frame: CallFrame,
  script: Script,
  blockId: string,
): ValueIterator {
  const block = script.blocks[blockId];
  if (!block) return 0;
  const resolved = thread.host.classRegistry.resolveOpcode(block.opcode);
  if (!resolved) {
    thread.host.noteMissingOpcode(block.opcode);
    return 0;
  }
  const def = resolved.def;
  if (!def.evaluate) {
    // 非报告器被插入输入槽（编辑器装配错误）：按缺失处理，安静取 0
    thread.host.noteMissingOpcode(block.opcode);
    return 0;
  }
  const args = yield* evalInputs(thread, frame, script, block);
  applyInputDefaults(def, args);
  const ctx = makeContext(thread, frame, script, block, args);
  const value = def.evaluate(ctx);
  if (isPromiseLike(value)) {
    const settled = yield makeAwaitSignal(value as Promise<Value>, true);
    return (settled ?? 0) as Value;
  }
  return value;
}

/** 未提供且无插件的输入按类型补默认值 */
function applyInputDefaults(def: BlockDefinition, args: Record<string, Value>): void {
  if (!def.inputs) return;
  for (const [name, spec] of Object.entries(def.inputs)) {
    if (args[name] !== undefined) continue;
    // 枚举/变量/列表/广播类下拉的取值存 fields（块实现按 fields 读取），
    // 默认值不注入 args——避免枚举标签（如「第 1 项」）走数字解析路径。
    if (spec.type === 'enum' || spec.type === 'variable' || spec.type === 'list' || spec.type === 'broadcast') continue;
    if (spec.type === 'color') {
      args[name] = spec.default ?? '#ff6680';
      continue;
    }
    args[name] = spec.default ?? defaultByInputType(spec.type);
  }
}

function defaultByInputType(type: BlockInputType): Value {
  if (type === 'boolean') return false;
  if (type === 'number' || type === 'angle') return 0;
  return '';
}

function makeContext(
  thread: Thread,
  frame: CallFrame,
  script: Script,
  block: Block,
  args: Record<string, Value>,
): BlockContext {
  return {
    vm: thread.host.vm,
    target: thread.target,
    args,
    block,
    script,
    // 公共契约类型为 yield void；实际可能透传内部等待信号（sequencer 私有约定）
    runBranch: (index: number) =>
      runBranch(thread, frame, script, block, index) as unknown as Generator<void, void, unknown>,
    evalInput: (name: string) =>
      evalInput(thread, frame, script, block, name) as unknown as Generator<void, Value, unknown>,
    thread: thread.asFacade(),
  };
}

/** C 型积木子栈执行（BlockContext.runBranch 的实现） */
function* runBranch(
  thread: Thread,
  frame: CallFrame,
  script: Script,
  block: Block,
  index: number,
): ChainIterator {
  const top = block.branches[index];
  if (top === null || top === undefined) return;
  yield* runChain(thread, frame, script, top);
}

/** 输入槽重新求值（BlockContext.evalInput 的实现；循环条件等） */
function* evalInput(
  thread: Thread,
  frame: CallFrame,
  script: Script,
  block: Block,
  name: string,
): ValueIterator {
  const inputId = block.inputs[name];
  if (inputId !== undefined && inputId !== null) {
    return yield* evalReporter(thread, frame, script, inputId);
  }
  return block.literals[name] ?? false;
}

// ---------- 工具 ----------

function isPromiseLike(v: unknown): v is Promise<unknown> {
  return typeof v === 'object' && v !== null && typeof (v as Promise<unknown>).then === 'function';
}

function isGeneratorLike(v: unknown): v is Generator<unknown, void, unknown> {
  return typeof v === 'object' && v !== null && typeof (v as Iterator<unknown>).next === 'function';
}
