/**
 * @failfish-studio/module-animation —— 2D 骨骼动画（可选模块）。
 *
 * 数据模型 'ff.skeleton-2d/1' 存于 doc.animations；时间线编辑器面板（.tsx）+
 * 播放积木（ff.animation）+ AnimationPlayer/AnimationService 运行时。
 * 服务注入协议与面板宿主注入协议见 runtime.ts / ui-context.ts 文件头。
 */
export {
  SKELETON_FORMAT,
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
  WhenParts,
} from './model';

export { applyEasing, sampleTrack, IDENTITY_SAMPLE } from './easing';
export type { TrackSample } from './easing';

export { poseAt, blendPose, rootPoseOf } from './pose';
export type { BonePose } from './pose';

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
