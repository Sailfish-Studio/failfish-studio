/**
 * 工程文档状态（zustand）：当前 doc、脏标记、选区、断点与版本号。
 * 一切文档修改走 apply()：克隆草稿 → 调用方用 core 的 mutations 纯函数改 →
 * 写回 + 入历史栈（coalesce/去重由 HistoryStack 处理）。
 * undo/redo/jumpTo 由历史栈通过注入的恢复回调写回本 store。
 */
import { create } from 'zustand/react';
import type { ProjectDoc } from '@failfish-studio/core';
import { historyStack } from '../history/history';

export interface ProjectState {
  doc: ProjectDoc | null;
  dirty: boolean;
  selectedNodeId: string | null;
  selectedScriptId: string | null;
  breakpoints: Set<string>;
  /** 视图重渲染信号：每次 doc 变化自增 */
  version: number;

  openProject(doc: ProjectDoc): void;
  closeProject(): void;
  apply(label: string, mutate: (draft: ProjectDoc) => void): void;
  undo(): void;
  redo(): void;
  jumpTo(index: number): void;
  selectNode(id: string | null): void;
  selectScript(id: string | null): void;
  toggleBreakpoint(blockId: string): void;
  /** 保存成功后由 apps 调用，清除脏标记 */
  markSaved(): void;
}

export const useProjectStore = create<ProjectState>((set, get) => ({
  doc: null,
  dirty: false,
  selectedNodeId: null,
  selectedScriptId: null,
  breakpoints: new Set<string>(),
  version: 0,

  openProject: (doc) => {
    historyStack.clear();
    historyStack.push('初始状态', doc);
    set({
      doc,
      dirty: false,
      selectedNodeId: null,
      selectedScriptId: null,
      breakpoints: new Set<string>(),
      version: get().version + 1,
    });
  },

  closeProject: () => {
    historyStack.clear();
    set({
      doc: null,
      dirty: false,
      selectedNodeId: null,
      selectedScriptId: null,
      breakpoints: new Set<string>(),
      version: get().version + 1,
    });
  },

  apply: (label, mutate) => {
    const current = get().doc;
    if (!current) return;
    const draft = structuredClone(current);
    // mutate 抛错则原状态保持不变、不入历史
    mutate(draft);
    set({ doc: draft, dirty: true, version: get().version + 1 });
    historyStack.push(label, draft);
  },

  undo: () => {
    historyStack.undo();
  },

  redo: () => {
    historyStack.redo();
  },

  jumpTo: (index) => {
    historyStack.jumpTo(index);
  },

  selectNode: (id) => {
    set({ selectedNodeId: id });
  },

  selectScript: (id) => {
    set({ selectedScriptId: id });
  },

  toggleBreakpoint: (blockId) => {
    set((s) => {
      const next = new Set(s.breakpoints);
      if (next.has(blockId)) next.delete(blockId);
      else next.add(blockId);
      return { breakpoints: next };
    });
  },

  markSaved: () => {
    set({ dirty: false });
  },
}));

// 历史栈恢复回调：写回 doc（不再次入栈），并 bump version 驱动视图重渲染
historyStack.setRestore((doc) => {
  useProjectStore.setState((s) => ({ doc, dirty: true, version: s.version + 1 }));
});

/** 非 React 上下文可用的 action 集（MCP、命令系统、插件等） */
export const projectActions = {
  openProject: (doc: ProjectDoc): void => useProjectStore.getState().openProject(doc),
  closeProject: (): void => useProjectStore.getState().closeProject(),
  apply: (label: string, mutate: (draft: ProjectDoc) => void): void =>
    useProjectStore.getState().apply(label, mutate),
  undo: (): void => useProjectStore.getState().undo(),
  redo: (): void => useProjectStore.getState().redo(),
  jumpTo: (index: number): void => useProjectStore.getState().jumpTo(index),
  selectNode: (id: string | null): void => useProjectStore.getState().selectNode(id),
  selectScript: (id: string | null): void => useProjectStore.getState().selectScript(id),
  toggleBreakpoint: (blockId: string): void => useProjectStore.getState().toggleBreakpoint(blockId),
  markSaved: (): void => useProjectStore.getState().markSaved(),
};
