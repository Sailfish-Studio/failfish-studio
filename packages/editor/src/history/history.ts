/**
 * 快照式历史栈（撤销/重做）。
 * project-store 在每次 apply 时 push 新快照；恢复动作通过注入回调完成，
 * 历史 themselves 不依赖 zustand，便于单测与复用。
 */
import type { ProjectDoc } from '@failfish-studio/core';

export interface HistoryEntry {
  readonly label: string;
  readonly doc: ProjectDoc;
  readonly ts: number;
}

/** 同 label 快照合并窗口（ms）：快速连续的同类编辑只留一份 */
const COALESCE_MS = 400;
/** 历史上限，超出丢弃最老 */
const LIMIT = 200;

function sameDoc(a: ProjectDoc, b: ProjectDoc): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export class HistoryStack {
  private entries: HistoryEntry[] = [];
  private pointer = -1;
  private restore: ((doc: ProjectDoc) => void) | null = null;

  /** 注入快照恢复回调（project-store 启动时设置：写回 doc 并 version++） */
  setRestore(fn: (doc: ProjectDoc) => void): void {
    this.restore = fn;
  }

  /** 当前指针位置（-1 = 空栈） */
  pointerIndex(): number {
    return this.pointer;
  }

  canUndo(): boolean {
    return this.pointer > 0;
  }

  canRedo(): boolean {
    return this.pointer >= 0 && this.pointer < this.entries.length - 1;
  }

  /** 入栈新快照。指针不在栈顶时（已 undo 过）丢弃其后历史（分支重写）。 */
  push(label: string, doc: ProjectDoc): void {
    if (this.pointer < this.entries.length - 1) {
      this.entries = this.entries.slice(0, this.pointer + 1);
    }
    const top = this.entries[this.pointer];
    if (top) {
      // 去重：与栈顶快照完全一致则跳过（无实际变更）
      if (sameDoc(top.doc, doc)) return;
      // coalesce：400ms 内同 label 的连续编辑合并覆盖为一份
      if (top.label === label && Date.now() - top.ts <= COALESCE_MS) {
        this.entries[this.pointer] = { label, doc, ts: Date.now() };
        return;
      }
    }
    this.entries.push({ label, doc, ts: Date.now() });
    if (this.entries.length > LIMIT) {
      this.entries.splice(0, this.entries.length - LIMIT);
    }
    this.pointer = this.entries.length - 1;
  }

  undo(): boolean {
    if (!this.canUndo()) return false;
    this.pointer--;
    this.restore?.(this.entries[this.pointer].doc);
    return true;
  }

  redo(): boolean {
    if (!this.canRedo()) return false;
    this.pointer++;
    this.restore?.(this.entries[this.pointer].doc);
    return true;
  }

  /** 历史面板跳转：恢复到指定下标的快照 */
  jumpTo(index: number): void {
    if (this.entries.length === 0) return;
    const target = Math.min(this.entries.length - 1, Math.max(0, index));
    if (target === this.pointer) return;
    this.pointer = target;
    this.restore?.(this.entries[target].doc);
  }

  /** 历史面板列表（副本，按时间正序） */
  list(): HistoryEntry[] {
    return this.entries.slice();
  }

  clear(): void {
    this.entries = [];
    this.pointer = -1;
  }
}

/** 编辑器全局历史栈（project-store 启动时注入恢复回调） */
export const historyStack = new HistoryStack();
