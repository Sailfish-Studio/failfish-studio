/**
 * module-3d 注册入口（懒加载协议）。
 *
 * - register(ctx)：apps 动态 import 本包后调用（或经宿主加载器）。
 *   幂等：重复调用视为热重载 —— 贡献同 key 覆盖，积木类先清后注册避免 id 冲突。
 * - dispose()：卸载 —— 撤 3D 渲染器工厂、积木类、全部贡献与运行时桥状态；
 *   卸载后 2D 编辑器完全不受影响（3D 场景回落到引擎的「3D 模块未启用」占位）。
 * - registerUi(register, ctx)：注册 'edit.scene3d' 面板组件；ctx 为 apps 注入的
 *   编辑器 hooks（ModuleUiContext，apps 集成时按此实现）。
 */
import type {
  CommandContribution,
  ModuleManifest,
  PanelContribution,
  RegistryHub,
  StageToolContribution,
} from '@failfish-studio/core';
import { clearScene3DRenderer, setScene3DRenderer } from '@failfish-studio/engine';
import { OBJECT3D_BLOCKS, unbindVmFacade } from './blocks';
import { Renderer3D } from './gl/renderer3d';
import { MODULE3D_NODE_TYPES } from './nodes';
import { clearOrbitState, toggleOrbitEnabled } from './orbit';
import { Scene3dPanel } from './panel/Scene3dPanel';
import { setModuleUiContext, type ModuleUiContext, type PanelComponentRegistrar } from './ui-context';

export const MODULE_ID = 'module-3d';

export const MODULE3D_MANIFEST: ModuleManifest = {
  id: MODULE_ID,
  name: '3D 场景',
  version: '0.1.0',
  layer: 'module',
  depends: ['engine'],
  optional: true,
  permissions: ['gpu'],
  load: 'lazy',
  source: 'builtin',
  description: 'WebGL2 3D 场景渲染（按能力回退）、mesh/light 节点、3D 对象积木与轨道视角控制。',
};

/** 面板贡献：center 折叠面板（组件 id 'edit.scene3d'，由 registerUi 注册组件本体） */
const PANEL_CONTRIBUTIONS: readonly PanelContribution[] = [
  {
    kind: 'panel',
    id: 'panel.scene3d',
    module: MODULE_ID,
    title: '3D 场景',
    order: 40,
    component: 'edit.scene3d',
    placement: 'center',
    icon: 'cube',
  },
];

/** 「3D 视角」舞台工具开关：命令 + stageTool 贡献成对出现 */
export const ORBIT_COMMAND_ID = 'module-3d.toggle-orbit';

const ORBIT_CONTRIBUTIONS: readonly (CommandContribution | StageToolContribution)[] = [
  {
    kind: 'command',
    id: ORBIT_COMMAND_ID,
    module: MODULE_ID,
    title: '3D 视角',
    handler: () => {
      toggleOrbitEnabled();
    },
  },
  {
    kind: 'stageTool',
    id: 'module-3d.stage-tool-orbit',
    module: MODULE_ID,
    title: '3D 视角',
    order: 10,
    icon: 'camera',
    command: ORBIT_COMMAND_ID,
  },
];

let hubRef: RegistryHub | null = null;

/** 模块内共享的 hub 引用（面板读取 nodeType 贡献用）；未注册时为 null。 */
export function getModule3dHub(): RegistryHub | null {
  return hubRef;
}

/**
 * 注册 module-3d：清单 → 节点类型/面板/命令/舞台工具贡献 → 积木类 →
 * 3D 场景渲染器工厂（SceneRuntime 在 sceneType '3d' 时改走 Renderer3D）。
 */
export function register(ctx: { hub: RegistryHub }): void {
  const hub = ctx.hub;
  hubRef = hub;
  if (!hub.modules.has(MODULE_ID)) {
    hub.modules.register(MODULE3D_MANIFEST);
  }
  // 热重载安全：先清本模块旧积木类，避免 class id 冲突
  if (hub.blockClasses.classExists(OBJECT3D_BLOCKS.id)) {
    hub.blockClasses.unregisterModule(MODULE_ID);
  }
  for (const contribution of MODULE3D_NODE_TYPES) hub.modules.addContribution(contribution);
  for (const contribution of PANEL_CONTRIBUTIONS) hub.modules.addContribution(contribution);
  for (const contribution of ORBIT_CONTRIBUTIONS) hub.modules.addContribution(contribution);
  hub.blockClasses.registerClass(OBJECT3D_BLOCKS, MODULE_ID);
  setScene3DRenderer((canvas) => new Renderer3D(canvas));
  hub.modules.markLoaded(MODULE_ID);
}

/**
 * 卸载 module-3d（幂等）：撤渲染器工厂与运行时状态，撤全部贡献与积木类。
 * hub.modules.unload 的异常在注册表内部隔离（返回错误对象，不抛出）。
 */
export function dispose(): void {
  clearScene3DRenderer();
  unbindVmFacade();
  clearOrbitState();
  const hub = hubRef;
  hubRef = null;
  if (hub !== null) {
    hub.blockClasses.unregisterModule(MODULE_ID);
    hub.modules.removeContributionsOf(MODULE_ID);
    void hub.modules.unload(MODULE_ID);
  }
}

/**
 * 注册面板组件（apps 组装时调用；ctx 结构见 ModuleUiContext）。
 * - register：ui 的 registerPanelComponent 同形回调
 * - ctx：useProjectStore / useUiStore / commandRegistry（editor hooks 注入）
 */
export function registerUi(register: PanelComponentRegistrar, ctx: ModuleUiContext): void {
  setModuleUiContext(ctx);
  register('edit.scene3d', () => Scene3dPanel);
}
