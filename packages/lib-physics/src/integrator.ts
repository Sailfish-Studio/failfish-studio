/**
 * 纯函数物理积分器（无副作用、无 IO）：
 * 半隐式欧拉积分 + 舞台边界碰撞（反弹/摩擦/重力），逐帧把速度积分到位置。
 *
 * 单位约定（与 lib-2d-essentials 的舞台坐标一致）：
 * - 舞台坐标：中心原点、+x 右、+y 上；
 * - 速度：单位/秒（vx 向右、vy 向上）；
 * - 重力：单位/秒²，正数向下（拉低 vy）；
 * - 反弹（bounce）与摩擦（friction）为 0..100 百分比：
 *   反弹 → 碰撞后速度按百分比保留（100 = 完全弹性、0 = 停在边缘）；
 *   摩擦 → 每秒把速度按百分比指数衰减（100 = 立即静止）。
 *
 * 速度与参数的运行时状态存放在目标 effects 命名空间（见 PHYS_EFFECT_KEYS），
 * 本模块不读写 effects —— 那是 services.ts（宿主侧 PhysicsService）与
 * physics.ts（积木侧）的职责；这里只做可单测的纯数学。
 */

/** 单个目标的瞬时物理状态（位置 + 速度） */
export interface PhysicsState {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

/** 物理参数（从 effects 桥读取；此处已是归一化前的原始语义） */
export interface PhysicsParams {
  /** 重力（单位/秒²，正数向下）；缺省 DEFAULT_GRAVITY */
  gravity: number;
  /** 反弹百分比 0..100；缺省 0 */
  bounce: number;
  /** 摩擦百分比 0..100（每秒速度衰减）；缺省 0 */
  friction: number;
}

/** 舞台逻辑尺寸（世界单位） */
export interface StageBounds {
  width: number;
  height: number;
}

/** 目标造型尺寸（世界单位；供边缘碰撞计算） */
export interface BodySize {
  width: number;
  height: number;
}

/** 一次积分的结果：新状态 + 本帧是否贴地（grounded） */
export interface StepResult extends PhysicsState {
  readonly grounded: boolean;
}

/** 缺省重力：900 单位/秒²（480×360 舞台从顶落到地约 0.9 秒，接近手感） */
export const DEFAULT_GRAVITY = 900;

/** 贴地判定容差（世界单位；积分后浮点误差兜底） */
export const GROUNDED_EPSILON = 1e-6;

const clampPercent = (v: number): number => Math.min(Math.max(Number.isFinite(v) ? v : 0, 0), 100);

/**
 * 一步积分（dtMs 毫秒）：
 * 1. 摩擦：v *= (1 - friction/100)^dt（帧率无关的指数衰减）；
 * 2. 重力：vy -= gravity * dt（+y 向上，重力正数向下）；
 * 3. 位移：x += vx*dt、y += vy*dt；
 * 4. 边界：越过舞台边缘（按造型尺寸回夹）时把该轴速度按反弹系数取反。
 *
 * dt 不大于 0 或参数非有限时原样返回（grounded 按当前位置计算）。
 * 造型比舞台大时各轴限位夹到 0（目标停留在舞台中心）。
 */
export function stepPhysics(
  state: PhysicsState,
  params: PhysicsParams,
  dtMs: number,
  bounds: StageBounds,
  size: BodySize,
): StepResult {
  const groundedNow = isAtFloor(state, bounds, size);
  const dt = dtMs / 1000;
  if (!Number.isFinite(dt) || dt <= 0) {
    return { ...state, grounded: groundedNow };
  }
  const restitution = clampPercent(params.bounce) / 100;
  const friction01 = clampPercent(params.friction) / 100;
  const decay = Math.pow(1 - friction01, dt);
  let { x, y, vx, vy } = state;
  if (friction01 >= 1) {
    vx = 0;
    vy = 0;
  } else {
    vx *= decay;
    vy *= decay;
  }
  const gravity = Number.isFinite(params.gravity) ? params.gravity : DEFAULT_GRAVITY;
  vy -= gravity * dt;
  x += vx * dt;
  y += vy * dt;

  // 边界碰撞（造型比舞台大时限位 0，目标留在中心）
  const limitX = Math.max(0, bounds.width / 2 - size.width / 2);
  const limitY = Math.max(0, bounds.height / 2 - size.height / 2);
  let touchedFloor = false;
  if (y < -limitY) {
    y = -limitY;
    if (vy < 0) vy = -vy * restitution;
    touchedFloor = true;
  } else if (y > limitY) {
    y = limitY;
    if (vy > 0) vy = -vy * restitution;
  }
  if (x < -limitX) {
    x = -limitX;
    if (vx < 0) vx = -vx * restitution;
  } else if (x > limitX) {
    x = limitX;
    if (vx > 0) vx = -vx * restitution;
  }
  return { x, y, vx, vy, grounded: touchedFloor || isAtFloor({ x, y }, bounds, size) };
}

/** 位置是否贴住舞台下缘（地板）——「等待落地」/「已落地？」的判据 */
export function isAtFloor(
  state: Readonly<Pick<PhysicsState, 'x' | 'y'>>,
  bounds: StageBounds,
  size: BodySize,
): boolean {
  // 地板限位 = -(H/2 - h/2)；贴地即 y 不高于限位（含容差）；造型比舞台高时限位为 0（中心即贴地）
  const limitY = Math.max(0, bounds.height / 2 - size.height / 2);
  return state.y <= -limitY + GROUNDED_EPSILON;
}
