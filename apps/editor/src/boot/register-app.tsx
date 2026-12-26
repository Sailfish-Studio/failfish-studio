/**
 * 壳层面板 / 命令注册（apps/editor）。
 *
 * - registerPanelComponent：本代理拥有的三个面板组件（pm.history / app.settings / app.extensions）
 * - registerEditorPanels()：编辑面板组件（另一代理实现：edit.palette / edit.scene-tree /
 *   edit.workspace / edit.stage / edit.inspector / edit.debugger …）
 * - 壳层模块（app-editor-shell）贡献：面板（含 modal placement）+ 命令，挂到统一注册表
 * - registerCoreCommands(deps)：内置命令接线（保存/导出/新建/管理器/运行/停止）
 */
import type { CommandContribution, ModuleManifest, PanelContribution } from '@failfish-studio/core';
import {
  collectDocAssets,
  commandRegistry,
  projectActions,
  projectManager,
  registerCoreCommands,
  useProjectStore,
  useUiStore,
} from '@failfish-studio/editor';
import { registerPanelComponent, withViewTransition } from '@failfish-studio/ui';
import { ExtensionsDialog } from '../panels/ExtensionsDialog';
import { HistoryPanel } from '../panels/HistoryPanel';
import { SettingsDialog } from '../panels/SettingsDialog';
import { getRuntime } from '../runtime/editor-runtime';
import { getBootHub } from './modules';
import { registerEditorPanels } from './register-editor-panels';

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function toast(text: string, kind: 'info' | 'success' | 'error' | 'warn' = 'info'): void {
  useUiStore.getState().pushToast(text, kind);
}

function downloadTextFile(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** dirty 工程离开前确认；返回 false = 用户取消 */
function confirmDiscardDirty(): boolean {
  const { doc, dirty } = useProjectStore.getState();
  if (doc !== null && dirty) {
    return window.confirm('当前项目有未保存的修改，确定要离开吗？');
  }
  return true;
}

// ---------- 内置命令实现（注入 commandRegistry 的 CoreCommandDeps） ----------

async function saveProject(): Promise<void> {
  const { doc } = useProjectStore.getState();
  if (doc === null) {
    toast('当前没有打开的项目', 'warn');
    return;
  }
  try {
    await projectManager.save(doc, collectDocAssets(doc));
    projectActions.markSaved();
    toast(`已保存「${doc.name}」`, 'success');
  } catch (err) {
    toast(`保存失败：${errorMessage(err)}`, 'error');
  }
}

async function exportProject(): Promise<void> {
  const { doc } = useProjectStore.getState();
  if (doc === null) {
    toast('当前没有打开的项目', 'warn');
    return;
  }
  try {
    const pack = projectManager.exportPack(doc, collectDocAssets(doc));
    downloadTextFile(pack.filename, pack.content, 'application/json');
    toast(`已导出 ${pack.filename}`, 'success');
  } catch (err) {
    toast(`导出失败：${errorMessage(err)}`, 'error');
  }
}

function newProject(): void {
  if (!confirmDiscardDirty()) return;
  projectActions.closeProject();
}

function openProjectManager(): void {
  if (!confirmDiscardDirty()) return;
  projectActions.closeProject();
}

function runProject(): void {
  try {
    getRuntime()?.start();
  } catch (err) {
    toast(`运行时未就绪：${errorMessage(err)}`, 'warn');
  }
}

function stopProject(): void {
  try {
    getRuntime()?.stop();
  } catch (err) {
    toast(`停止失败：${errorMessage(err)}`, 'warn');
  }
}

// ---------- 壳层模块（统一注册表中的贡献来源） ----------

const SHELL_MODULE_ID = 'app-editor-shell';

const SHELL_MODULE: ModuleManifest = {
  id: SHELL_MODULE_ID,
  name: '编辑器壳层',
  version: '0.1.0',
  layer: 'app',
  depends: ['core-blocks', 'engine'],
  optional: false,
  permissions: [],
  load: 'static',
  source: 'builtin',
  description: '项目管理器、历史、设置、扩展管理等壳层面板与命令',
};

const SHELL_PANELS: readonly PanelContribution[] = [
  {
    kind: 'panel',
    id: 'pm.history',
    module: SHELL_MODULE_ID,
    title: '历史',
    component: 'pm.history',
    placement: 'left',
    icon: 'undo',
    order: 90,
  },
  {
    kind: 'panel',
    id: 'app.settings',
    module: SHELL_MODULE_ID,
    title: '设置',
    component: 'app.settings',
    placement: 'modal',
    icon: 'gear',
    order: 10,
  },
  {
    kind: 'panel',
    id: 'app.extensions',
    module: SHELL_MODULE_ID,
    title: '扩展与插件',
    component: 'app.extensions',
    placement: 'modal',
    icon: 'grid',
    order: 20,
  },
];

function setPanelOpen(id: string, open: boolean): void {
  withViewTransition('ff-panel', () => {
    useUiStore.setState((s) => ({ openPanels: { ...s.openPanels, [id]: open } }));
  });
}

const SHELL_COMMANDS: readonly CommandContribution[] = [
  {
    kind: 'command',
    id: 'app.openSettings',
    module: SHELL_MODULE_ID,
    title: '打开设置',
    shortcut: 'Mod+,',
    handler: () => {
      useUiStore.getState().setDialog('app.settings');
    },
  },
  {
    kind: 'command',
    id: 'app.openExtensions',
    module: SHELL_MODULE_ID,
    title: '扩展与插件管理',
    shortcut: 'Mod+Shift+X',
    handler: () => {
      useUiStore.getState().setDialog('app.extensions');
    },
  },
  {
    kind: 'command',
    id: 'app.openHistory',
    module: SHELL_MODULE_ID,
    title: '打开历史面板',
    handler: () => {
      setPanelOpen('pm.history', true);
    },
  },
];

/**
 * 壳层注册入口（main.tsx 在 bootModules() 之后调用一次）：
 * 组件注册 → 面板代理注册 → 注册表贡献 → 内置命令接线。
 */
export function registerApp(): void {
  // 1) 壳层面板组件（Dialog 型 modal 面板由 App 的对话框层渲染）
  registerPanelComponent('pm.history', () => HistoryPanel);
  registerPanelComponent('app.settings', () => SettingsDialog);
  registerPanelComponent('app.extensions', () => ExtensionsDialog);
  // 2) 编辑面板组件（另一代理实现；见 src/boot/register-editor-panels.ts）
  registerEditorPanels();
  // 3) 壳层模块 + 贡献挂到统一注册表（syncCommandContributions 的事件监听会自动同步命令）
  const hub = getBootHub();
  if (!hub.modules.has(SHELL_MODULE_ID)) {
    hub.modules.register(SHELL_MODULE);
    hub.modules.markLoaded(SHELL_MODULE_ID);
    for (const panel of SHELL_PANELS) hub.modules.addContribution(panel);
    for (const command of SHELL_COMMANDS) hub.modules.addContribution(command);
  }
  // 4) 内置命令（保存/导出/新建/管理器/运行/停止）
  registerCoreCommands({
    saveProject,
    exportProject,
    newProject,
    openProjectManager,
    runProject,
    stopProject,
  });
}
