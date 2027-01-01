/**
 * @failfish-studio/lib-physics —— 2D 物理类库（速度/重力/反弹/摩擦、落地与碰撞感知）。
 *
 * 类库只 import core；每帧积分经 'physics' 服务由宿主挂接（services.ts 契约，
 * 纯积分器见 integrator.ts）：编辑器 editor-runtime 与导出播放器 runtime-boot
 * 在帧循环里对 vm.targets() 逐目标 step —— 「开启物理 + 设速度/重力」后目标
 * 在舞台上真实逐帧运动，HTML 导出同样生效。
 *
 * 积木状态全部走目标 effects 桥（参照 module-3d 的 `3d:mesh:` 模式）：
 *   phys:on / phys:vx / phys:vy / phys:gravity / phys:bounce / phys:friction
 * （键表见 physics.ts 的 PHYS_EFFECT_KEYS。）宿主未挂接服务时积木不报错，
 * 目标只是不运动（安全降级）。
 */
import type { BlockClassDefinition, ModuleManifest, RegistryHub } from '@failfish-studio/core';
import { PHYSICS_BLOCKS } from './physics';

export {
  PHYSICS_BLOCKS,
  PHYSICS_OPCODES,
  PHYS_EFFECT_KEYS,
  isPhysicsOn,
  isGrounded,
  isTouching,
  effectOf,
} from './physics';
export {
  PHYSICS_SERVICE_KEY,
  PhysicsService,
  type PhysicsServiceContract,
  type PhysicsServiceOptions,
} from './services';
export {
  DEFAULT_GRAVITY,
  GROUNDED_EPSILON,
  isAtFloor,
  stepPhysics,
  type BodySize,
  type PhysicsParams,
  type PhysicsState,
  type StageBounds,
  type StepResult,
} from './integrator';

export const LIB_ID = 'lib-physics';

export const LIB_MANIFEST: ModuleManifest = {
  id: LIB_ID,
  name: '物理类库',
  version: '0.1.0',
  layer: 'library',
  depends: [],
  optional: true,
  permissions: [],
  load: 'static',
  source: 'builtin',
  description: '2D 物理：速度/重力/反弹/摩擦积分、落地与碰撞感知、等待落地/碰撞。',
};

export const LIB_CLASSES: readonly BlockClassDefinition[] = [PHYSICS_BLOCKS];

export function registerLibrary(hub: RegistryHub): void {
  hub.registerBuiltinLibrary(LIB_MANIFEST, LIB_CLASSES);
}
