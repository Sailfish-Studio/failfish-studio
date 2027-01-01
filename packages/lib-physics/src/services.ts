/**
 * 'physics' 服务契约与默认实现（宿主侧）。
 *
 * 每帧积分的挂接方式（照 module-animation 的 AnimationService 集成模式）：
 * 宿主（apps/editor 的 editor-runtime / packages/packager 的 runtime-boot）在组装
 * 运行时时创建 PhysicsService 并 `vm.services.set('physics', svc)`，再在帧循环里
 * （编辑器：scene.onFrame；导出播放器：runtime.onFrame）对 `vm.targets()` 逐目标
 * `svc.step(dtMs, target)`。dt 由宿主的 performance.now() 差值给出（夹上限防大步）。
 *
 * 物理积木（physics.ts）只读写 effects（phys: 命名空间），不依赖本服务存在；
 * 本服务是「effects 状态 → 逐帧位置推进」的唯一执行者，缺失时目标静止但积木不报错。
 */
import type { TargetApi } from '@failfish-studio/core';
import { DEFAULT_GRAVITY, stepPhysics, type BodySize, type StageBounds } from './integrator';
import { PHYS_EFFECT_KEYS, isPhysicsOn } from './physics';

/** VM 服务定位器键 */
export const PHYSICS_SERVICE_KEY = 'physics';

/** 宿主可注入的尺寸提供者（缺省：480×360 舞台、80×80 造型，与 lib-2d-essentials 兜底一致） */
export interface PhysicsServiceOptions {
  /** 舞台逻辑尺寸（世界单位） */
  getStageSize?: () => { width: number; height: number };
  /** 目标造型尺寸（世界单位）；编辑器侧桥接 'stage' 服务的 getCostumeSize */
  getCostumeSize?: (target: TargetApi) => { width: number; height: number };
}

/**
 * 'physics' 服务契约（引擎/宿主可实现）：单目标积分一帧。
 * step 语义：读取目标 effects 的物理参数与速度 → 积分 → 写回 target.x/y 与
 * phys:vx/vy（碰撞反弹后的值）。物理未开启（phys:on ≠ 1）或目标已删除时 no-op。
 */
export interface PhysicsServiceContract {
  /** 单目标积分一帧（dtMs 为本帧毫秒数；建议宿主夹上限 250ms 防后台回来大步） */
  step(dtMs: number, target: TargetApi): void;
  /** 批量：对 targets 逐一 step（宿主帧循环传 vm.targets()） */
  stepAll(dtMs: number, targets: readonly TargetApi[]): void;
  /** 目标是否开启物理（effects 桥 phys:on） */
  isOn(target: TargetApi): boolean;
}

/** effects 数值读取（缺失 / 非有限时回退 fallback；防御外部写入 NaN） */
function finiteOf(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** 默认实现：纯积分器（integrator.ts）+ effects 桥读写 */
export class PhysicsService implements PhysicsServiceContract {
  private readonly getStageSize: () => { width: number; height: number };
  private readonly getCostumeSize: ((target: TargetApi) => { width: number; height: number }) | null;

  constructor(opts: PhysicsServiceOptions = {}) {
    this.getStageSize = opts.getStageSize ?? ((): { width: number; height: number } => ({ width: 480, height: 360 }));
    this.getCostumeSize = opts.getCostumeSize ?? null;
  }

  step(dtMs: number, target: TargetApi): void {
    if (!target.exists || !isPhysicsOn(target)) return;
    const effects = target.effects;
    const result = stepPhysics(
      { x: target.x, y: target.y, vx: finiteOf(effects[PHYS_EFFECT_KEYS.vx], 0), vy: finiteOf(effects[PHYS_EFFECT_KEYS.vy], 0) },
      {
        gravity: finiteOf(effects[PHYS_EFFECT_KEYS.gravity], DEFAULT_GRAVITY),
        bounce: finiteOf(effects[PHYS_EFFECT_KEYS.bounce], 0),
        friction: finiteOf(effects[PHYS_EFFECT_KEYS.friction], 0),
      },
      dtMs,
      this.boundsOf(),
      this.sizeOf(target),
    );
    target.x = result.x;
    target.y = result.y;
    effects[PHYS_EFFECT_KEYS.vx] = result.vx;
    effects[PHYS_EFFECT_KEYS.vy] = result.vy;
  }

  stepAll(dtMs: number, targets: readonly TargetApi[]): void {
    for (const target of targets) this.step(dtMs, target);
  }

  isOn(target: TargetApi): boolean {
    return isPhysicsOn(target);
  }

  // ---------- 内部 ----------

  private boundsOf(): StageBounds {
    try {
      const size = this.getStageSize();
      if (Number.isFinite(size.width) && Number.isFinite(size.height)) return { width: size.width, height: size.height };
    } catch {
      // 兜底
    }
    return { width: 480, height: 360 };
  }

  private sizeOf(target: TargetApi): BodySize {
    const sizeAt = this.getCostumeSize;
    if (sizeAt === null) return { width: 80, height: 80 };
    try {
      const size = sizeAt(target);
      if (Number.isFinite(size.width) && Number.isFinite(size.height)) return { width: size.width, height: size.height };
    } catch {
      // 兜底
    }
    return { width: 80, height: 80 };
  }
}
