/**
 * @failfish-studio/module-animation —— 2D 骨骼动画（可选模块）。
 *
 * 数据模型 'ff.skeleton-2d/2'（兼容读取 /1）存于 doc.animations；时间线编辑器
 * 面板（.tsx）+ 播放积木（ff.animation）+ AnimationPlayer/AnimationService
 * 运行时 + v2 蒙皮部件渲染（skinning.ts，engine part provider）。
 * 服务注入协议与面板宿主注入协议见 runtime.ts / ui-context.ts 文件头。
 */
export {
  SKELETON_FORMAT,
  SKELETON_FORMAT_V1,
  SKELETON_FORMATS,
  isSkeletonFormat,
  EASING_NAMES,
  listSkeletonAssets,
  isSkeletonAsset,
  asSkeletonData,
  validateSkeleton,
  parseWhen,
  composeWhen,
  createDefaultSkeleton,
  makeBoneId,
  makeClipId,
  makeStateId,
  makeAnimationId,
  makePartId,
} from './model';
export type {
  Easing,
  SkeletonBone,
  BoneKeyframe,
  BoneTrack,
  AnimationClip,
  AnimationState,
  StateTransition,
  SkeletonData,
  SkeletonPart,
  SkeletonPartOffset,
  SkeletonBinding,
  WhenParts,
} from './model';

export { applyEasing, sampleTrack, IDENTITY_SAMPLE } from './easing';
export type { TrackSample } from './easing';

export { poseAt, blendPose, rootPoseOf, defaultPoseOf, defaultPoseMapOf, partWorldTransform } from './pose';
export type { BonePose, PartWorldTransform } from './pose';

export {
  ANIMATION_SERVICE_KEY,
  BONE_EFFECT_PREFIX,
  boneEffectKey,
  AnimationPlayer,
  AnimationService,
} from './runtime';
export type {
  VarProbe,
  StateChangeHandler,
  AnimationPlayerOptions,
  AnimationServiceContract,
} from './runtime';

export {
  setSkinningService,
  getSkinningService,
  boundSkeletonOf,
  computeNodeParts,
  createPartProvider,
} from './skinning';

export { ANIMATION_BLOCKS, ANIMATION_OPCODES, getAnimationService } from './blocks';

export {
  MODULE_ID,
  ANIMATION_MANIFEST,
  register,
  dispose,
  registerUi,
} from './register';

export {
  setModuleUiContext,
  getModuleUiContext,
  useModuleUi,
} from './ui-context';
export type {
  ModuleToastKind,
  ModuleProjectStoreState,
  ModuleProjectStore,
  ModuleUiStoreState,
  ModuleUiStore,
  ModuleCommandRegistry,
  ModuleUiContext,
  PanelComponentRegistrar,
} from './ui-context';
