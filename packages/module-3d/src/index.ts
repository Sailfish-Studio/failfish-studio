/**
 * @failfish-studio/module-3d —— 可选 3D 场景模块（懒加载、失败隔离）。
 *
 * 宿主集成（apps，见 boot/modules.ts 懒加载入口）：
 *   import * as m3d from '@failfish-studio/module-3d';
 *   m3d.register({ hub });                 // 清单 + 贡献 + 积木类 + 3D 渲染器工厂
 *   m3d.registerUi(registerPanelComponent, { useProjectStore, useUiStore, commandRegistry });
 *   m3d.dispose();                         // 卸载（撤全部贡献，2D 编辑不受影响）
 *
 * 懒加载协议：本包经动态 import 加载（manifest.load 'lazy'）；register 失败只影响
 * 本模块 —— 宿主应 try/catch（ModuleRegistry.load 亦提供全捕获路径）。
 * WebGL2 不可用时渲染器 no-op（2D 渲染器占位提示），模块自身 UI 给出提示。
 */
export { MODULE_ID, MODULE3D_MANIFEST, register, dispose, registerUi, getModule3dHub, ORBIT_COMMAND_ID } from './register';
export { acquire, createProgram, createArrayBuffer, createElementBuffer, detectWebGL2, hexToRgb, parseShaderErrors, type ShaderError } from './gl/context';
export {
  boxGeometry,
  planeGeometry,
  sphereGeometry,
  builtinGeometry,
  parseGltf,
  BUILTIN_GEOMETRIES,
  type GeometryData,
} from './gl/geometry';
export { Renderer3D, collectSceneCustomNodes, collectLighting } from './gl/renderer3d';
export { MODULE3D_NODE_TYPES, meshNodeDefaults, lightNodeDefaults } from './nodes';
export {
  OBJECT3D_BLOCKS,
  MESH_EFFECT_KEYS,
  LIGHT_EFFECT_KEYS,
  bindVmFacade,
  unbindVmFacade,
  nodeEffectOf,
  hexColorToNumber,
  numberColorToHex,
} from './blocks';
export {
  attachOrbit,
  isOrbitEnabled,
  setOrbitEnabled,
  toggleOrbitEnabled,
  getOrbitPitch,
  clearOrbitState,
  type OrbitHandle,
} from './orbit';
export { Scene3dPanel, entrySceneOf } from './panel/Scene3dPanel';
export {
  setModuleUiContext,
  getModuleUiContext,
  useModuleUi,
  type ModuleUiContext,
  type ModuleProjectStore,
  type ModuleProjectStoreState,
  type ModuleUiStore,
  type ModuleUiStoreState,
  type ModuleCommandRegistry,
  type ModuleToastKind,
  type PanelComponentRegistrar,
} from './ui-context';
