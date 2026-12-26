/**
 * ModuleUiContext：模块面板访问编辑器能力的契约（module-animation 版）。
 *
 * module 层不能 import editor（分层约束），面板编辑工程文档所需的 store hook 与
 * 命令入口由 apps 组装时注入：宿主调用 registerUi(register, ctx) 时传入
 * 结构兼容的 editor hooks（zustand store 的 hook 形状）。
 * 本接口从包根导出，apps 集成时按此实现（apps/editor 的 boot/modules.ts
 * 已按同款协议为 module-3d 注入 useProjectStore/useUiStore/commandRegistry）。
 *
 * 注：module-3d / module-shaders 定义了结构一致的同名接口（各模块不互相 import，
 * 按任务约定）。
 */
import type { ProjectDoc } from '@failfish-studio/core';
import type { ComponentType } from 'react';

export type ModuleToastKind = 'info' | 'success' | 'error' | 'warn';

/** useProjectStore 的最小面（结构兼容 editor 的 project-store） */
export interface ModuleProjectStoreState {
  doc: ProjectDoc | null;
  selectedNodeId: string | null;
  /** 克隆草稿 → mutations → 写回 + 入历史栈（label 用于撤销列表） */
  apply(label: string, mutate: (draft: ProjectDoc) => void): void;
  selectNode(id: string | null): void;
}

export interface ModuleProjectStore {
  (): ModuleProjectStoreState;
  /** 非 React 上下文读取（zustand 提供） */
  getState(): ModuleProjectStoreState;
}

/** useUiStore 的最小面（结构兼容 editor 的 ui-store） */
export interface ModuleUiStoreState {
  pushToast(text: string, kind?: ModuleToastKind): string;
}

export interface ModuleUiStore {
  (): ModuleUiStoreState;
  getState(): ModuleUiStoreState;
}

/** 命令中心最小面：与 editor commandRegistry.execute 同形（异常由实现方转 toast） */
export interface ModuleCommandRegistry {
  execute(id: string, arg?: unknown): void | Promise<void>;
}

export interface ModuleUiContext {
  readonly useProjectStore: ModuleProjectStore;
  readonly useUiStore: ModuleUiStore;
  readonly commandRegistry: ModuleCommandRegistry;
}

/** 面板组件注册回调（ui 的 registerPanelComponent 同形） */
export type PanelComponentRegistrar = (id: string, load: () => ComponentType) => void;

let current: ModuleUiContext | null = null;

/** registerUi 时保存 ctx（幂等覆盖：模块热重载场景）。 */
export function setModuleUiContext(ctx: ModuleUiContext | null): void {
  current = ctx;
}

export function getModuleUiContext(): ModuleUiContext | null {
  return current;
}

/** React hook 形状（ctx 稳定，无订阅需求）；未注入（registerUi 未被调用）返回 null。 */
export function useModuleUi(): ModuleUiContext | null {
  return current;
}
