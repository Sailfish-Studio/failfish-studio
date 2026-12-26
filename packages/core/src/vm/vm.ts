/**
 * VirtualMachine：积木运行时。
 * - loadDoc 重建运行时；greenFlag 启动 hat 为 ff.event.start 的脚本（仅本体目标）
 * - broadcast / key hat 在全部存活目标（本体 + 克隆）上启动
 * - step(frameBudgetMs)：正常模式每线程每帧至多 1 个积木；turbo（或 warp 过程内）跑到预算耗尽
 * - 广播等待 Promise 在相关线程结束后 resolve；克隆持有创建时的变量快照
 */
import type { TargetApi, VMFacade } from '../blocks/types';
import type { BlockClassRegistry } from '../blocks/registry';
import type { ProjectDoc, ProjectNode, Script, Value } from '../project/model';
import { newId } from '../project/ids';
import { EventBus } from '../events/event-bus';
import {
  LoopBreakSignal,
  ProcedureReturnSignal,
  StopAllSignal,
  StopTargetSignal,
  StopThreadSignal,
  Thread,
  isVMAwaitSignal,
  monoNow,
  type ProcedureTarget,
  type SequencerHost,
  type VMAwaitSignal,
} from './sequencer';
import { RuntimeTarget, type TargetHost } from './target';

export type VMEvents = {
  started: { at: number };
  stopped: { reason: 'stop-all' | 'reload' };
  'thread-started': { threadId: string; nodeId: string; scriptId: string };
  'thread-finished': { threadId: string; nodeId: string; scriptId: string };
  'clone-created': { targetId: string; nodeId: string };
  'clone-deleted': { targetId: string; nodeId: string };
  'var-changed': { id: string; value: Value; cloud: boolean };
  'missing-opcode': { opcode: string };
};

export interface VMBlockTiming {
  count: number;
  totalMs: number;
}

export interface VMMetrics {
  threadsAlive: number;
  lastStepMs: number;
  blockTimes: Map<string, VMBlockTiming>;
}

export interface VirtualMachineOptions {
  readonly classRegistry: BlockClassRegistry;
}

interface BroadcastWaiter {
  readonly threadIds: Set<string>;
  readonly resolve: () => void;
}

export class VirtualMachine implements VMFacade, SequencerHost, TargetHost {
  readonly events = new EventBus<VMEvents>();
  /** opcode 解析失败记录（每 opcode 仅 console.warn 一次） */
  readonly missingOpcodes = new Set<string>();
  /** 调试器断点（块 id） */
  readonly breakpoints = new Set<string>();
  readonly metrics: VMMetrics;

  readonly classRegistry: BlockClassRegistry;
  /** 引擎/编辑器注入的服务定位器（音频、舞台控制等）；类库经 ctx.vm.services.get() 访问，缺失即 no-op */
  readonly services = new Map<string, unknown>();
  private doc: ProjectDoc | null = null;
  private baseTargets = new Map<string, RuntimeTarget>();
  private clones: RuntimeTarget[] = [];
  private threads: Thread[] = [];
  private globalVars = new Map<string, Value>();
  private globalLists = new Map<string, Value[]>();
  private cloudFlags = new Map<string, boolean>();
  private pressedKeys = new Set<string>();
  private broadcastWaiters: BroadcastWaiter[] = [];
  private warnedProcedures = new Set<string>();
  private _running = false;
  private _turbo = false;
  private _paused = false;
  private _pointerDown = false;

  constructor(opts: VirtualMachineOptions) {
    this.classRegistry = opts.classRegistry;
    this.metrics = { threadsAlive: 0, lastStepMs: 0, blockTimes: new Map() };
  }

  /** 舞台尺寸（类库「碰到边缘就反弹」等需要；loadDoc 时更新） */
  get stageWidth(): number { return this.doc?.settings.stageWidth ?? 480; }
  get stageHeight(): number { return this.doc?.settings.stageHeight ?? 360; }

  /** 类型化服务读取（音频/舞台/自定义桥），无服务时返回 undefined */
  getService<T>(key: string): T | undefined {
    return this.services.get(key) as T | undefined;
  }

  // ---------- VMFacade ----------

  get running(): boolean { return this._running; }
  get turbo(): boolean { return this._turbo; }
  set turbo(value: boolean) { this._turbo = value; }

  now(): number { return Date.now(); }

  varDefault(id: string): Value {
    return this.doc?.variables.find((v) => v.id === id)?.value ?? 0;
  }

  /** 运行时全局变量读取（宿主侧服务——动画状态机条件等——用；未初始化返回 undefined） */
  getVarValue(id: string): Value | undefined {
    return this.globalVars.get(id);
  }

  targets(): readonly TargetApi[] {
    return [...this.baseTargets.values(), ...this.clones];
  }

  keyPressed(key: string): boolean {
    const k = normalizeKeyName(key);
    if (k === '任意') return this.pressedKeys.size > 0;
    return this.pressedKeys.has(k);
  }

  setKeyPressed(key: string, down: boolean): void {
    const k = normalizeKeyName(key);
    if (down) {
      if (this.pressedKeys.has(k)) return;
      this.pressedKeys.add(k);
      this.fireKeyHats(k);
    } else {
      this.pressedKeys.delete(k);
    }
  }

  get pointerDown(): boolean { return this._pointerDown; }

  setPointerDown(down: boolean): void {
    this._pointerDown = down;
  }

  createCloneOf(nodeId: string): TargetApi | null {
    // 接受节点 id（本体）或目标 id（克隆本体再克隆）
    const source = this.baseTargets.get(nodeId) ?? this.clones.find((c) => c.id === nodeId);
    if (!source || !source.exists) return null;
    const clone = source.makeClone(newId('tgt'));
    this.clones.push(clone);
    this.events.emit('clone-created', { targetId: clone.id, nodeId: clone.nodeId });
    return clone;
  }

  broadcast(name: string, wait?: boolean): Promise<void> | void {
    const canonical = this.resolveBroadcastName(name);
    const started: Thread[] = [];
    const doc = this.doc;
    if (doc) {
      for (const target of this.liveTargets()) {
        const node = doc.nodes[target.nodeId];
        if (!node) continue;
        for (const script of node.scripts) {
          if (!script.top) continue;
          const top = script.blocks[script.top];
          if (!top || top.opcode !== 'ff.event.broadcast') continue;
          if (this.resolveBroadcastName(top.fields.BROADCAST ?? '') !== canonical) continue;
          const thread = this.startThread(target, script, top.next);
          if (thread) started.push(thread);
        }
      }
    }
    if (wait !== true) return;
    if (started.length === 0) return Promise.resolve();
    return new Promise<void>((resolve) => {
      this.broadcastWaiters.push({ threadIds: new Set(started.map((t) => t.id)), resolve });
    });
  }

  stopAll(): void {
    this.terminateAllThreads();
    this.deleteAllClones();
    if (this._running) {
      this._running = false;
      this.events.emit('stopped', { reason: 'stop-all' });
    }
  }

  stopTarget(nodeId: string): void {
    for (const thread of [...this.threads]) {
      if (thread.target.nodeId === nodeId) this.finalizeThread(thread);
    }
  }

  // ---------- 生命周期 ----------

  /** 重建运行时：目标按节点初始化、变量取文档默认值、克隆与线程清空 */
  loadDoc(doc: ProjectDoc): void {
    const wasRunning = this._running;
    this.terminateAllThreads();
    this.deleteAllClones();
    this.doc = doc;
    this._turbo = doc.settings.turbo;
    this.globalVars = new Map(doc.variables.map((v) => [v.id, v.value]));
    this.globalLists = new Map(doc.lists.map((l) => [l.id, [...l.items]]));
    this.cloudFlags = new Map(doc.variables.map((v) => [v.id, v.cloud]));
    this.baseTargets = new Map(Object.values(doc.nodes).map((n) => [n.id, RuntimeTarget.fromNode(this, n)]));
    this.pressedKeys.clear();
    this._pointerDown = false;
    this._running = false;
    if (wasRunning) this.events.emit('stopped', { reason: 'reload' });
  }

  /** 停止全部线程与克隆 → 启动所有 hat 为 ff.event.start 的脚本（仅本体目标） */
  greenFlag(): void {
    this.terminateAllThreads();
    this.deleteAllClones();
    this._running = true;
    const doc = this.doc;
    if (doc) {
      for (const node of Object.values(doc.nodes)) {
        const target = this.baseTargets.get(node.id);
        if (!target || !target.exists) continue;
        for (const script of node.scripts) {
          if (!script.top) continue;
          const top = script.blocks[script.top];
          if (!top || top.opcode !== 'ff.event.start') continue;
          this.startThread(target, script, top.next);
        }
      }
    }
    this.events.emit('started', { at: this.now() });
  }

  /** 驱动全部线程一帧。 */
  step(frameBudgetMs = 8): void {
    const frameStart = monoNow();
    if (!this._paused) {
      for (const thread of [...this.threads]) {
        if (thread.status !== 'yield') continue;
        thread.blockCount = 0;
        this.runSlice(thread, frameStart, frameBudgetMs);
      }
    }
    this.metrics.threadsAlive = this.threads.length;
    this.metrics.lastStepMs = monoNow() - frameStart;
  }

  /** 启动节点上的指定脚本（顶块为 hat 时从其 next 开始） */
  startScript(nodeId: string, scriptId: string): void {
    const node = this.doc?.nodes[nodeId];
    if (!node) return;
    const target = this.baseTargets.get(nodeId);
    if (!target || !target.exists) return;
    const script = node.scripts.find((s) => s.id === scriptId);
    if (!script || script.top === null) return;
    const top = script.blocks[script.top];
    if (!top) return;
    const shape = this.classRegistry.resolveOpcode(top.opcode)?.def.shape;
    const start = shape === 'hat' ? top.next : script.top;
    this.startThread(target, script, start);
  }

  // ---------- 调试器 ----------

  get paused(): boolean { return this._paused; }

  pause(): void {
    this._paused = true;
  }

  resume(): void {
    this._paused = false;
  }

  /** 单步：每个线程推进一步；断点挂起的线程放行当前断点积木 */
  stepOnce(): void {
    for (const thread of [...this.threads]) {
      if (thread.status === 'breakpoint') {
        thread.breakpointPass = true;
        thread.blockCount = 0;
        this.stepThread(thread);
      } else if (thread.status === 'yield') {
        thread.blockCount = 0;
        this.stepThread(thread);
      }
    }
    this.metrics.threadsAlive = this.threads.length;
  }

  // ---------- SequencerHost ----------

  get vm(): VMFacade { return this; }

  hasBreakpoint(blockId: string): boolean {
    return this.breakpoints.has(blockId);
  }

  noteMissingOpcode(opcode: string): void {
    if (this.missingOpcodes.has(opcode)) return;
    this.missingOpcodes.add(opcode);
    console.warn(`[vm] 缺少积木实现: ${opcode}（请安装提供该积木的类库）`);
    this.events.emit('missing-opcode', { opcode });
  }

  warnMissingProcedure(proccode: string): void {
    if (this.warnedProcedures.has(proccode)) return;
    this.warnedProcedures.add(proccode);
    console.warn(`[vm] 未找到过程定义: ${proccode}`);
  }

  findProcedure(proccode: string, preferNodeId: string): ProcedureTarget | undefined {
    const doc = this.doc;
    if (!doc) return undefined;
    const visit = (node: ProjectNode): ProcedureTarget | undefined => {
      for (const script of node.scripts) {
        if (!script.top) continue;
        const top = script.blocks[script.top];
        if (!top || top.opcode !== 'procedures.define') continue;
        if (top.mutation?.proccode !== proccode) continue;
        return { script, startBlockId: top.next, mutation: top.mutation };
      }
      return undefined;
    };
    // 优先本节点（本地过程），再全局查找
    const preferred = preferNodeId !== '' ? doc.nodes[preferNodeId] : undefined;
    if (preferred) {
      const found = visit(preferred);
      if (found) return found;
    }
    for (const node of Object.values(doc.nodes)) {
      if (node === preferred) continue;
      const found = visit(node);
      if (found) return found;
    }
    return undefined;
  }

  blockEntered(opcode: string): void {
    const timing = this.metrics.blockTimes.get(opcode);
    if (timing) timing.count++;
    else this.metrics.blockTimes.set(opcode, { count: 1, totalMs: 0 });
  }

  blockTime(opcode: string, since: number): void {
    const delta = monoNow() - since;
    const timing = this.metrics.blockTimes.get(opcode);
    if (timing) timing.totalMs += delta;
    else this.metrics.blockTimes.set(opcode, { count: 0, totalMs: delta });
  }

  // ---------- TargetHost ----------

  getGlobalVar(id: string): Value | undefined {
    return this.globalVars.get(id);
  }

  setGlobalVar(id: string, value: Value): void {
    this.globalVars.set(id, value);
  }

  getGlobalList(id: string): Value[] | undefined {
    return this.globalLists.get(id);
  }

  setGlobalList(id: string, items: Value[]): void {
    this.globalLists.set(id, items);
  }

  isCloudVar(id: string): boolean {
    return this.cloudFlags.get(id) ?? false;
  }

  emitVarChanged(id: string, value: Value): void {
    this.events.emit('var-changed', { id, value, cloud: this.isCloudVar(id) });
  }

  snapshotVars(): ReadonlyMap<string, Value> {
    return this.globalVars;
  }

  snapshotLists(): ReadonlyMap<string, Value[]> {
    return this.globalLists;
  }

  /** 运行时删除：克隆直接移除并终止其线程；本体标记删除并停掉该节点（含克隆）全部线程 */
  deleteTarget(target: RuntimeTarget): void {
    if (target.isClone) {
      if (!this.clones.includes(target)) return;
      for (const thread of [...this.threads]) {
        if (thread.target === target) this.finalizeThread(thread);
      }
      this.clones = this.clones.filter((c) => c !== target);
      this.events.emit('clone-deleted', { targetId: target.id, nodeId: target.nodeId });
      return;
    }
    if (!target.exists) return;
    target.markDeleted();
    this.stopTarget(target.nodeId);
    for (const clone of [...this.clones]) {
      if (clone.nodeId === target.nodeId) this.deleteTarget(clone);
    }
  }

  // ---------- 内部驱动 ----------

  private runSlice(thread: Thread, frameStart: number, budgetMs: number): void {
    // 正常模式：每线程每帧一步（≈1 个积木）；turbo 或 warp 内：跑到预算耗尽
    if (!this._turbo && thread.warpDepth === 0) {
      this.stepThread(thread);
      return;
    }
    while (thread.alive && thread.status === 'yield') {
      this.stepThread(thread);
      if (thread.status !== 'yield') break;
      if (thread.blockCount >= thread.currentCap()) break; // 同步积木数防呆上限
      if (monoNow() - frameStart >= budgetMs) break; // 预算耗尽强制让步
    }
  }

  private stepThread(thread: Thread): void {
    const iter = thread.iterator;
    let result: IteratorResult<VMAwaitSignal | undefined, void>;
    const pending = thread.takePendingThrow();
    try {
      if (pending !== null) result = iter.throw(pending.err);
      else result = iter.next(thread.takeResumeValue());
    } catch (err) {
      this.handleThreadSignal(thread, err);
      return;
    }
    if (result.done) {
      this.finalizeThread(thread);
      return;
    }
    const yielded = result.value;
    if (isVMAwaitSignal(yielded)) {
      thread.status = 'promise';
      const signal = yielded;
      signal.promise.then(
        (value: unknown) => thread.offerResume(signal.withValue ? value : undefined),
        (err: unknown) => thread.offerThrow(err),
      );
    } else {
      thread.status = 'yield';
    }
  }

  private handleThreadSignal(thread: Thread, err: unknown): void {
    if (err instanceof StopAllSignal) {
      this.stopAll();
      return;
    }
    if (err instanceof StopTargetSignal) {
      this.stopTarget(thread.target.nodeId);
      return;
    }
    if (err instanceof StopThreadSignal) {
      this.finalizeThread(thread);
      return;
    }
    if (err instanceof LoopBreakSignal || err instanceof ProcedureReturnSignal) {
      // 逃逸到线程顶层的信号：安静终止（编辑器装配错误，不崩溃）
      this.finalizeThread(thread);
      return;
    }
    console.warn(
      `[vm] 积木执行异常，线程已终止（对象「${thread.target.name}」/ 脚本 ${thread.topScript.id}）`,
      err,
    );
    this.finalizeThread(thread);
  }

  private startThread(target: RuntimeTarget, script: Script, startBlockId: string | null): Thread | null {
    // Scratch 语义：同一目标同一脚本重复启动 → 重启线程
    for (const thread of [...this.threads]) {
      if (thread.target === target && thread.topScript === script) this.finalizeThread(thread);
    }
    if (startBlockId === null) return null;
    const thread = new Thread(this, target, script, startBlockId);
    this.threads.push(thread);
    this.metrics.threadsAlive = this.threads.length;
    this.events.emit('thread-started', {
      threadId: thread.id,
      nodeId: target.nodeId,
      scriptId: script.id,
    });
    return thread;
  }

  private finalizeThread(thread: Thread): void {
    if (thread.status === 'done') return;
    thread.status = 'done';
    this.threads = this.threads.filter((t) => t !== thread);
    this.metrics.threadsAlive = this.threads.length;
    this.events.emit('thread-finished', {
      threadId: thread.id,
      nodeId: thread.target.nodeId,
      scriptId: thread.topScript.id,
    });
    // 广播等待：相关线程全部结束后 resolve
    for (const waiter of [...this.broadcastWaiters]) {
      waiter.threadIds.delete(thread.id);
      if (waiter.threadIds.size === 0) {
        this.broadcastWaiters = this.broadcastWaiters.filter((w) => w !== waiter);
        waiter.resolve();
      }
    }
  }

  private terminateAllThreads(): void {
    for (const thread of [...this.threads]) this.finalizeThread(thread);
    this.broadcastWaiters = [];
  }

  private deleteAllClones(): void {
    for (const clone of [...this.clones]) {
      this.clones = this.clones.filter((c) => c !== clone);
      this.events.emit('clone-deleted', { targetId: clone.id, nodeId: clone.nodeId });
    }
  }

  private liveTargets(): RuntimeTarget[] {
    const out: RuntimeTarget[] = [];
    for (const target of this.baseTargets.values()) {
      if (target.exists) out.push(target);
    }
    out.push(...this.clones);
    return out;
  }

  private resolveBroadcastName(value: string): string {
    const doc = this.doc;
    if (!doc) return value;
    for (const broadcast of doc.broadcasts) {
      if (broadcast.id === value || broadcast.name === value) return broadcast.name;
    }
    return value;
  }

  private fireKeyHats(pressedKey: string): void {
    const doc = this.doc;
    if (!doc) return;
    for (const target of this.liveTargets()) {
      const node = doc.nodes[target.nodeId];
      if (!node) continue;
      for (const script of node.scripts) {
        if (!script.top) continue;
        const top = script.blocks[script.top];
        if (!top || top.opcode !== 'ff.event.key') continue;
        const hatKey = normalizeKeyName(top.fields.KEY ?? '');
        if (hatKey !== '任意' && hatKey !== pressedKey) continue;
        this.startThread(target, script, top.next);
      }
    }
  }
}

/** 键名归一化：接受枚举标签与常见 DOM KeyboardEvent.key 名称 */
function normalizeKeyName(key: string): string {
  const raw = key;
  // DOM KeyboardEvent.key 的字面空格 ' ' 也要归一为「空格」（InputTracker 已先归一，此处兜底）
  if (raw === ' ') return '空格';
  const s = raw.trim().toLowerCase();
  switch (s) {
    case 'space':
    case '空格':
      return '空格';
    case 'up':
    case 'arrowup':
    case '↑':
      return '↑';
    case 'down':
    case 'arrowdown':
    case '↓':
      return '↓';
    case 'left':
    case 'arrowleft':
    case '←':
      return '←';
    case 'right':
    case 'arrowright':
    case '→':
      return '→';
    case 'any':
    case '任意':
      return '任意';
    default:
      return s;
  }
}
