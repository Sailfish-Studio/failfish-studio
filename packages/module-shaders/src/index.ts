/**
 * @failfish-studio/module-shaders —— 可选材质与着色器模块（懒加载、失败隔离）。
 *
 * 宿主集成（apps，见 boot/modules.ts 懒加载入口）：
 *   import * as ms from '@failfish-studio/module-shaders';
 *   ms.register({ hub });
 *   ms.registerUi(registerPanelComponent, { useProjectStore, useUiStore, commandRegistry });
 *   const detachPost = ms.attachPostPipeline({ scene: runtime.scene }, () => canvas,
 *     (key) => doc?.shaders[key] ?? null);   // StagePanel 渲染后挂接
 *   ms.dispose();
 *
 * 懒加载与失败隔离与 module-3d 同约定：register 失败只影响本模块；
 * 后处理失败一律回退直绘，舞台功能不破坏。
 */
export { MODULE_ID, MODULE_SHADERS_MANIFEST, register, dispose, registerUi, getModuleShadersHub } from './register';
export {
  createShaderFromTemplate,
  createDefaultShader,
  duplicateShader,
  patchShader,
  deleteShader,
  listShaders,
  upsertShaderParam,
  removeShaderParam,
  DEFAULT_SHADER_TEMPLATE,
} from './shader-asset';
export {
  BUILTIN_SHADERS,
  builtinByKey,
  toDocShader,
  importBuiltinShader,
  type BuiltinShaderAsset,
} from './builtin';
export { compileGLSL, parseGlslErrors, type GlslError, type CompileGlslResult } from './compile/glsl';
export {
  compileWGSL,
  detectWebGPU,
  hashSource,
  PipelineCache,
  type GPUDeviceLike,
  type GPUShaderModuleLike,
  type GPUCompilationInfoLike,
  type WgslError,
  type CompileWgslResult,
  type PipelineCacheEntry,
} from './compile/wgsl';
export {
  createMaterialFromShader,
  patchMaterial,
  setMaterialUniform,
  setMaterialTexture,
  deleteMaterial,
  listMaterials,
  variantsOf,
  saveVariant,
  removeVariant,
  applyVariant,
  effectiveUniforms,
  materialIndexOf,
  materialByIndex,
  bindMaterialToTarget,
  applyMaterialToPost,
  applyMaterialToMeshColor,
  VARIANTS_KEY,
  MAT_OBJECT_EFFECT_KEY,
  type MaterialVariant,
} from './material';
export {
  PostPipeline,
  attachPostPipeline,
  setPostEffect,
  getPostEffect,
  postEffectSnapshot,
  clearPostEffects,
  enabledPostChain,
  postEnableKey,
  postStrengthKey,
  postParamKey,
  type PostChainEntry,
  type PostRuntimeLike,
} from './postprocess';
export {
  graphToGLSL,
  graphFromSource,
  ShaderGraphError,
  type ShaderGraph,
  type ShaderGraphNode,
  type ShaderGraphLink,
  type ShaderGraphNodeType,
} from './nodegraph';
export { ShaderEditorPanel } from './panel/ShaderEditorPanel';
export { MaterialPanel } from './panel/MaterialPanel';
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
