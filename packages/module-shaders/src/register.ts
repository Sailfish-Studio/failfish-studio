/**
 * module-shaders 注册入口（懒加载协议，与 module-3d 同约定）。
 *
 * - register(ctx)：apps 动态 import 本包后调用。清单 + 面板贡献（'edit.shaders'
 *   着色器 / 'edit.materials' 材质，center）+ 积木类 ff.shader。
 *   内置着色器库不进工程文档 —— 面板「从内置库导入」时才经 addShader 落地。
 * - dispose()：卸载全部贡献与运行时状态（post: 桥清空）。
 * - registerUi(register, ctx)：注册 'edit.shaders' / 'edit.materials' 面板组件。
 */
import type { ModuleManifest, PanelContribution, RegistryHub } from '@failfish-studio/core';
import { SHADER_BLOCKS } from './blocks';
import { MaterialPanel } from './panel/MaterialPanel';
import { ShaderEditorPanel } from './panel/ShaderEditorPanel';
import { clearPostEffects } from './postprocess';
import { setModuleUiContext, type ModuleUiContext, type PanelComponentRegistrar } from './ui-context';

export const MODULE_ID = 'module-shaders';

export const MODULE_SHADERS_MANIFEST: ModuleManifest = {
  id: MODULE_ID,
  name: '材质与着色器',
  version: '0.1.0',
  layer: 'module',
  depends: ['engine'],
  optional: true,
  permissions: ['gpu'],
  load: 'lazy',
  source: 'builtin',
  description: '着色器资产编辑（GLSL/WGSL）、材质/uniforms/变体、节点式着色器图与 WebGL2 后处理链。',
};

const PANEL_CONTRIBUTIONS: readonly PanelContribution[] = [
  {
    kind: 'panel',
    id: 'panel.shaders',
    module: MODULE_ID,
    title: '着色器',
    order: 50,
    component: 'edit.shaders',
    placement: 'center',
    icon: 'terminal',
  },
  {
    kind: 'panel',
    id: 'panel.materials',
    module: MODULE_ID,
    title: '材质',
    order: 51,
    component: 'edit.materials',
    placement: 'center',
    icon: 'layers',
  },
];

let hubRef: RegistryHub | null = null;

/** 模块内共享的 hub 引用（面板读取贡献用）；未注册时为 null。 */
export function getModuleShadersHub(): RegistryHub | null {
  return hubRef;
}

/** 注册 module-shaders：清单 → 面板贡献 → 积木类（ff.shader）。 */
export function register(ctx: { hub: RegistryHub }): void {
  const hub = ctx.hub;
  hubRef = hub;
  if (!hub.modules.has(MODULE_ID)) {
    hub.modules.register(MODULE_SHADERS_MANIFEST);
  }
  // 热重载安全：先清本模块旧积木类，避免 class id 冲突
  if (hub.blockClasses.classExists(SHADER_BLOCKS.id)) {
    hub.blockClasses.unregisterModule(MODULE_ID);
  }
  for (const contribution of PANEL_CONTRIBUTIONS) hub.modules.addContribution(contribution);
  hub.blockClasses.registerClass(SHADER_BLOCKS, MODULE_ID);
  hub.modules.markLoaded(MODULE_ID);
}

/** 卸载 module-shaders（幂等）：撤全部贡献、积木类与 post: 桥状态。 */
export function dispose(): void {
  clearPostEffects();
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
  register('edit.shaders', () => ShaderEditorPanel);
  register('edit.materials', () => MaterialPanel);
}
