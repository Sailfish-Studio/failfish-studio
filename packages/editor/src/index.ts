/**
 * @failfish-studio/editor 公共入口（apps 层契约）。
 * 编辑器服务层：UI 状态、工程状态与历史、命令中心、项目管理与持久化、
 * 用户模块来源加载、运行时组装与 MCP 桥。
 */

// UI 状态
export { useUiStore, loadSettings, applyDomSideEffects, resolveTheme } from './state/ui-store';
export type { EditorSettings, Toast, ToastKind, UiState, WorkspaceViewport } from './state/ui-store';

// 工程状态与历史
export { useProjectStore, projectActions } from './state/project-store';
export type { ProjectState } from './state/project-store';
export { historyStack, HistoryStack } from './history/history';
export type { HistoryEntry } from './history/history';

// 命令中心
export { commandRegistry, registerCoreCommands, syncCommandContributions } from './commands/commands';
export type { EditorCommand, CoreCommandDeps } from './commands/commands';

// 项目管理
export { projectManager, collectDocAssets, captureThumbFromCanvas } from './projects/project-manager';
export type { ImportPackResult, ExportPackResult } from './projects/project-manager';
export { PROJECT_TEMPLATES, applyTemplate, createFromTemplate } from './projects/templates';
export type { TemplateDef } from './projects/templates';
export { detectStorage } from './projects/storage';
export type { ProjectStorage, ProjectPayload, ProjectRecord } from './projects/storage';

// 用户模块来源加载
export { loadModuleFromFile, loadModuleFromUrl, describeModule, declaresRegister, isIntranetAddress } from './loading/module-sources';
export type { LoadResult, LoadedModuleMeta, DeclaredManifest, ModuleMetaInfo, ModuleManifestLike } from './loading/module-sources';

// 运行时组装
export { createEditorRuntime } from './runtime/runtime';
export type { EditorRuntime, EditorRuntimeOptions, VMRuntime, CloudRuntime, RuntimeFrameStats } from './runtime/runtime';

// MCP 桥
export { mcpBridge, createMcpBridge, McpBridge } from './mcp/mcp';
export type { McpToolDef, McpCallResult, McpWindowBridge } from './mcp/mcp';
