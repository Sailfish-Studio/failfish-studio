/**
 * 调试服务：currentBlockId 广播 + 线程快照 + 断点同步 + 指标缓存。
 *
 * core 的 VirtualMachine 没有公开的「线程列表 / 每线程当前块」API
 * （threads 为私有字段，Thread 也不经事件暴露当前位置），因此：
 * - 线程列表经 vm.events 'thread-started' / 'thread-finished' 维护；
 * - currentBlockId 只在用户于调试面板选中线程时设置为该线程脚本的入口块
 *   （导航用途的高亮，不代表执行位置）；
 * - 断点：projectStore.breakpoints → 运行中 vm.breakpoints 双向单向同步（store → vm）。
 */
import type { ProjectDoc, Script, VirtualMachine } from '@failfish-studio/core';
import { useProjectStore } from '@failfish-studio/editor';

export interface ThreadRow {
  readonly id: string;
  readonly nodeId: string;
  readonly nodeName: string;
  readonly scriptId: string;
  readonly startedAt: number;
  ended: boolean;
}

interface BindTarget {
  readonly vm: VirtualMachine;
}

type Listener = () => void;

class DebuggerService {
  private vm: VirtualMachine | null = null;
  private off: Array<() => void> = [];
  private threads = new Map<string, ThreadRow>();
  private currentBlockId: string | null = null;
  private readonly currentListeners = new Set<Listener>();
  private readonly threadListeners = new Set<Listener>();
  private lastBreakpoints: ReadonlySet<string> = new Set();

  /** 运行时初始化时由 editor-runtime 调用 */
  bind(target: BindTarget, getDoc: () => ProjectDoc | null): void {
    this.unbind();
    this.vm = target.vm;
    const doc = getDoc();
    const nameOf = (nodeId: string): string => doc?.nodes[nodeId]?.name ?? nodeId;
    const offStarted = target.vm.events.on('thread-started', (p) => {
      this.threads.set(p.threadId, {
        id: p.threadId,
        nodeId: p.nodeId,
        nodeName: nameOf(p.nodeId),
        scriptId: p.scriptId,
        startedAt: Date.now(),
        ended: false,
      });
      this.notifyThreads();
    });
    const offFinished = target.vm.events.on('thread-finished', (p) => {
      const row = this.threads.get(p.threadId);
      if (row) {
        row.ended = true;
        this.notifyThreads();
      }
    });
    // 工程断点 → 运行中 VM 断点（store → vm 单向）
    const syncBreakpoints = (set: ReadonlySet<string>): void => {
      if (this.vm === null) return;
      this.vm.breakpoints.clear();
      for (const id of set) this.vm.breakpoints.add(id);
      this.lastBreakpoints = set;
    };
    syncBreakpoints(useProjectStore.getState().breakpoints);
    const offStore = useProjectStore.subscribe((state) => {
      if (state.breakpoints !== this.lastBreakpoints) syncBreakpoints(state.breakpoints);
    });
    this.off = [offStarted, offFinished, offStore];
  }

  unbind(): void {
    for (const off of this.off) off();
    this.off = [];
    this.vm = null;
    this.threads.clear();
    if (this.currentBlockId !== null) {
      this.currentBlockId = null;
      this.notifyCurrent();
    }
    this.notifyThreads();
  }

  get vmOrNull(): VirtualMachine | null {
    return this.vm;
  }

  // ---------- 线程 ----------

  /** 快照缓存：同一份数据返回同一引用（useSyncExternalStore 用 Object.is 比较） */
  private listCache: ThreadRow[] = [];

  threadsSnapshot(): ThreadRow[] {
    return this.listCache;
  }

  subscribeThreads(listener: Listener): () => void {
    this.threadListeners.add(listener);
    return () => {
      this.threadListeners.delete(listener);
    };
  }

  private notifyThreads(): void {
    this.listCache = [...this.threads.values()];
    for (const l of [...this.threadListeners]) l();
  }

  // ---------- 当前块高亮 ----------

  getCurrentBlockId(): string | null {
    return this.currentBlockId;
  }

  setCurrentBlockId(id: string | null): void {
    if (this.currentBlockId === id) return;
    this.currentBlockId = id;
    this.notifyCurrent();
  }

  subscribeCurrentBlock(listener: Listener): () => void {
    this.currentListeners.add(listener);
    return () => {
      this.currentListeners.delete(listener);
    };
  }

  private notifyCurrent(): void {
    for (const l of [...this.currentListeners]) l();
  }
}

/** 由线程信息定位入口块（hat 脚本从 next 开始，其余从 top 开始） */
export function entryBlockIdOf(script: Script | undefined): string | null {
  if (!script || script.top === null) return null;
  const top = script.blocks[script.top];
  return top?.next ?? script.top;
}

export const debuggerService = new DebuggerService();
