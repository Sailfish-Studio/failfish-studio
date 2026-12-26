/**
 * 注册编辑面板组件（workspace/stage/scene-tree/inspector/debugger/variables/costumes/sounds）。
 *
 * - 组件注册：registerPanelComponent（ui 面板宿主按 component id 取用）。
 * - 面板贡献：hub.modules.addContribution（kind 'panel'，module 'app-editor-panels'，
 *   该模块在本文件内先 register + markLoaded——module 必须已注册才能贡献）。
 * - placement 约定（与壳层对齐）：left=调色板+场景树，right=舞台+检查器+调试器，
 *   center=工作区 tab 组（积木/造型/声音/变量 + 模块面板如 edit.shaders）。
 * - 同步注册工作区命令（commandRegistry + hub 'command' 贡献）。
 * - 幂等：重复调用视为热重载（模块已注册则跳过 register，组件/贡献覆盖更新）。
 */
import type { ModuleManifest, PanelContribution, RegistryHub } from '@failfish-studio/core';
import { registerPanelComponent } from '@failfish-studio/ui';
import type { ComponentType } from 'react';
import { CostumesPanel } from '../panels/CostumesPanel';
import { DebuggerPanel } from '../panels/DebuggerPanel';
import { InspectorPanel } from '../panels/InspectorPanel';
import { PalettePanel } from '../panels/PalettePanel';
import { SceneTreePanel } from '../panels/SceneTreePanel';
import { SoundsPanel } from '../panels/SoundsPanel';
import { StagePanel } from '../panels/StagePanel';
import { VariablesPanel } from '../panels/VariablesPanel';
import { WorkspacePanel } from '../workspace/WorkspacePanel';
import { registerWorkspaceCommands } from '../workspace/commands';
import { installWorkspaceStyles } from '../workspace/workspace-styles';
import { getHub } from '../services/hub';

const APP_PANELS_MODULE: ModuleManifest = {
  id: 'app-editor-panels',
  name: '编辑器面板',
  version: '0.1.0',
  layer: 'app',
  depends: ['core-blocks', 'engine'],
  optional: false,
  permissions: [],
  load: 'static',
  source: 'builtin',
  description: '工作区、舞台、场景树、检查器、调试器与变量/造型/声音编辑面板',
};

const PANELS: readonly PanelContribution[] = [
  {
    kind: 'panel',
    id: 'edit.palette',
    module: 'app-editor-panels',
    title: '积木',
    component: 'edit.palette',
    placement: 'left',
    order: 10,
    icon: 'grid',
  },
  {
    kind: 'panel',
    id: 'edit.scene-tree',
    module: 'app-editor-panels',
    title: '场景树',
    component: 'edit.scene-tree',
    placement: 'left',
    order: 20,
    icon: 'layers',
  },
  {
    kind: 'panel',
    id: 'edit.workspace',
    module: 'app-editor-panels',
    title: '工作区',
    component: 'edit.workspace',
    placement: 'center',
    order: 5,
    icon: 'cube',
  },
  {
    kind: 'panel',
    id: 'edit.variables',
    module: 'app-editor-panels',
    title: '变量',
    component: 'edit.variables',
    placement: 'center',
    order: 20,
    icon: 'variable',
  },
  {
    kind: 'panel',
    id: 'edit.costumes',
    module: 'app-editor-panels',
    title: '造型',
    component: 'edit.costumes',
    placement: 'center',
    order: 30,
    icon: 'image',
  },
  {
    kind: 'panel',
    id: 'edit.sounds',
    module: 'app-editor-panels',
    title: '声音',
    component: 'edit.sounds',
    placement: 'center',
    order: 40,
    icon: 'sound',
  },
  {
    kind: 'panel',
    id: 'edit.stage',
    module: 'app-editor-panels',
    title: '舞台',
    component: 'edit.stage',
    placement: 'right',
    order: 10,
    icon: 'play',
  },
  {
    kind: 'panel',
    id: 'edit.inspector',
    module: 'app-editor-panels',
    title: '检查器',
    component: 'edit.inspector',
    placement: 'right',
    order: 20,
    icon: 'gear',
  },
  {
    kind: 'panel',
    id: 'edit.debugger',
    module: 'app-editor-panels',
    title: '调试器',
    component: 'edit.debugger',
    placement: 'right',
    order: 30,
    icon: 'terminal',
  },
];

/** 面板组件注册表（id = contribution.component） */
const COMPONENTS: ReadonlyArray<[string, () => ComponentType]> = [
  ['edit.palette', () => PalettePanel],
  ['edit.workspace', () => WorkspacePanel],
  ['edit.stage', () => StagePanel],
  ['edit.scene-tree', () => SceneTreePanel],
  ['edit.inspector', () => InspectorPanel],
  ['edit.debugger', () => DebuggerPanel],
  ['edit.variables', () => VariablesPanel],
  ['edit.costumes', () => CostumesPanel],
  ['edit.sounds', () => SoundsPanel],
];

export function registerEditorPanels(): void {
  const hub: RegistryHub = getHub();
  installWorkspaceStyles();

  // 模块清单（贡献的 module 必须已注册）
  if (!hub.modules.has(APP_PANELS_MODULE.id)) {
    hub.modules.register(APP_PANELS_MODULE);
  }
  hub.modules.markLoaded(APP_PANELS_MODULE.id);

  // 组件注册（重复注册覆盖 → 热替换）
  for (const [id, load] of COMPONENTS) {
    registerPanelComponent(id, load);
  }

  // 面板贡献（同 key 覆盖更新）
  for (const panel of PANELS) {
    hub.modules.addContribution(panel);
  }

  // 命令贡献 + commandRegistry（幂等覆盖）
  registerWorkspaceCommands(hub);
}
