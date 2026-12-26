/**
 * module-animation 注册入口（懒加载协议）。
 *
 * - register(ctx)：宿主动态 import 本包后调用（packager runtime-boot 与编辑器
 *   懒加载入口都按 { hub, ... } 形状传入）。幂等：重复调用视为热重载 ——
 *   贡献同 key 覆盖，积木类先清后注册避免 id 冲突。
 * - dispose()：卸载 —— 撤积木类、全部贡献与模块状态；卸载后 2D 编辑器完全不受
 *   影响（动画资产仍在 doc.animations 中，只是不再有积木与面板）。
 * - registerUi(register, ctx)：注册 'edit.animation' 面板组件；ctx 为 apps 注入的
 *   编辑器 hooks（ModuleUiContext，apps 集成时按此实现）。
 *
 * 运行时服务注入见 runtime.ts 文件头「服务注入集成点」（apps 层职责）。
 */
import type { ModuleManifest, PanelContribution, RegistryHub } from '@failfish-studio/core';
import { ANIMATION_BLOCKS } from './blocks';
import { AnimationPanel } from './panel/AnimationPanel';
import { installAnimationStyles } from './panel/animation-styles';
import { setModuleUiContext, type ModuleUiContext, type PanelComponentRegistrar } from './ui-context';

export const MODULE_ID = 'module-animation';

export const ANIMATION_MANIFEST: ModuleManifest = {
  id: MODULE_ID,
  name: '骨骼动画',
  version: '0.1.0',
  layer: 'module',
  depends: [],
  optional: true,
  permissions: [],
  load: 'lazy',
  source: 'builtin',
  description: '2D 骨骼动画（ff.skeleton-2d/1）：动画资产编辑器、时间线、状态机与播放积木。',
};

/** 面板贡献：center 折叠面板（组件 id 'edit.animation'，由 registerUi 注册组件本体） */
const PANEL_CONTRIBUTIONS: readonly PanelContribution[] = [
  {
    kind: 'panel',
    id: 'panel.animation',
    module: MODULE_ID,
    title: '动画',
    order: 50,
    component: 'edit.animation',
    placement: 'center',
    icon: 'animation',
  },
];

/** 已注册的 hub（dispose 反注册用）；未注册时为 null。 */
let hubRef: RegistryHub | null = null;

/**
 * 注册 module-animation：清单 → 面板贡献 → 积木类。
 * hub 缺失（宿主未按协议传 hub）时 warn 并跳过 —— 失败只影响本模块。
 */
export function register(ctx: { hub: RegistryHub }): void {
  const hub = ctx.hub;
  if (hub === undefined || hub === null) {
    console.warn('[module-animation] register 未收到 hub，模块未注册（宿主应传 { hub, ... }）');
    return;
  }
  hubRef = hub;
  if (!hub.modules.has(MODULE_ID)) {
    hub.modules.register(ANIMATION_MANIFEST);
  }
  // 热重载安全：先清本模块旧积木类，避免 class id 冲突
  if (hub.blockClasses.classExists(ANIMATION_BLOCKS.id)) {
    hub.blockClasses.unregisterModule(MODULE_ID);
  }
  for (const contribution of PANEL_CONTRIBUTIONS) hub.modules.addContribution(contribution);
  hub.blockClasses.registerClass(ANIMATION_BLOCKS, MODULE_ID);
  hub.modules.markLoaded(MODULE_ID);
}

/**
 * 卸载 module-animation（幂等）：撤全部贡献与积木类。
 * hub.modules.unload 的异常在注册表内部隔离（返回错误对象，不抛出）。
 */
export function dispose(): void {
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
  installAnimationStyles();
  register('edit.animation', () => AnimationPanel);
}
