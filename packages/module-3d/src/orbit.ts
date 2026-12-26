/**
 * 轨道摄像机控制（编辑态）。
 *
 * - attach(canvas, getCameraProps, setProps, cameraNodeId?)：在画布上挂接指针/滚轮事件。
 *   左键拖动 = 环绕（yaw 持久化到 props.rotation；pitch 存模块内每相机状态 ——
 *   CameraProps 没有俯仰字段，pitch 无法写回文档，由 Renderer3D 渲染时经
 *   getOrbitPitch 读取叠加）；滚轮 = 距离（沿视线缩放 eye，写回 x/y/z）；
 *   中键/右键 = 平移（eye 与环绕中心一起移动，写回 x/y/z）。
 * - 提供命令/舞台工具开关：setOrbitEnabled / toggleOrbitEnabled（stageTool 贡献
 *   「3D 视角」绑定该命令；关闭时画布操作仍保留给 2D 编辑手势）。
 *
 * v1 简化：编辑态 gizmo 不做；「摄像机节点选中时启用」由宿主（apps 集成）在调用
 * attach 前自行判定，本模块只提供开关与事件处理。
 */
import type { CameraProps } from '@failfish-studio/core';
import { Camera3D, forwardOf, type Vec3 } from '@failfish-studio/engine';

const ROTATE_SENSITIVITY = 0.008; // 弧度 / 像素
const PAN_SENSITIVITY = 0.0016; // 世界单位 / 像素（按距离缩放）
const WHEEL_FACTOR = 0.0012; // exp 因子
const MIN_DIST = 0.05;
const MAX_DIST = 2000;

interface OrbitCameraState {
  pitch: number;
  target: Vec3;
}

let orbitEnabled = true;
const cameraStates = new Map<string, OrbitCameraState>();

export function isOrbitEnabled(): boolean {
  return orbitEnabled;
}

export function setOrbitEnabled(on: boolean): void {
  orbitEnabled = on;
}

/** 切换并返回新状态（stageTool 命令 handler 调用）。 */
export function toggleOrbitEnabled(): boolean {
  orbitEnabled = !orbitEnabled;
  return orbitEnabled;
}

/** 读取相机节点的轨道俯仰覆盖（Renderer3D 叠加到 view3d；无状态返回 null）。 */
export function getOrbitPitch(cameraNodeId: string): number | null {
  const state = cameraStates.get(cameraNodeId);
  return state === undefined ? null : state.pitch;
}

/** 清空全部轨道状态（模块卸载时调用）。 */
export function clearOrbitState(): void {
  cameraStates.clear();
  orbitEnabled = true;
}

/** 当前环绕中心（未初始化时用视线与原点平面交点的近似：原点）。 */
function orbitTargetOf(cameraNodeId: string): OrbitCameraState {
  let state = cameraStates.get(cameraNodeId);
  if (state === undefined) {
    state = { pitch: 0, target: [0, 0, 0] };
    cameraStates.set(cameraNodeId, state);
  }
  return state;
}

/** 把视图（含 pitch 覆盖）写回 CameraProps（可持久化部分：eye + yaw 旋转）。 */
function commitView(cameraNodeId: string, view: { eye: Vec3; yaw: number; pitch: number }, setProps: (patch: Partial<CameraProps>) => void): void {
  setProps({
    x: view.eye[0],
    y: view.eye[1],
    z: view.eye[2],
    rotation: (view.yaw * 180) / Math.PI,
  });
  const state = cameraStates.get(cameraNodeId);
  if (state !== undefined) state.pitch = view.pitch;
}

export interface OrbitHandle {
  /** 移除全部事件监听（幂等）。 */
  detach(): void;
}

/**
 * 挂接轨道控制。getCameraProps 返回 null 时本帧忽略（如相机未选中/已删除）。
 * 返回带 detach() 的句柄。非 DOM 环境（无 pointer 事件）安全 no-op。
 */
export function attachOrbit(
  canvas: HTMLCanvasElement,
  getCameraProps: () => CameraProps | null,
  setProps: (patch: Partial<CameraProps>) => void,
  cameraNodeId = '_active',
): OrbitHandle {
  let dragging: 'orbit' | 'pan' | null = null;
  let lastX = 0;
  let lastY = 0;
  let detached = false;

  const onPointerDown = (e: PointerEvent): void => {
    if (!orbitEnabled) return;
    if (getCameraProps() === null) return;
    if (e.button === 0) dragging = 'orbit';
    else if (e.button === 1 || e.button === 2) dragging = 'pan';
    else return;
    lastX = e.clientX;
    lastY = e.clientY;
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // 某些宿主不支持 pointer capture：仍可拖动，只是移出画布后丢失
    }
    e.preventDefault();
  };

  const onPointerMove = (e: PointerEvent): void => {
    if (dragging === null || !orbitEnabled) return;
    const props = getCameraProps();
    if (props === null) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    const state = orbitTargetOf(cameraNodeId);
    if (dragging === 'orbit') {
      const view = Camera3D.fromProps(props);
      const withPitch = { ...view, pitch: state.pitch };
      const dist = Math.max(MIN_DIST, distance(view.eye, state.target));
      const next = Camera3D.orbit(withPitch, state.target, -dx * ROTATE_SENSITIVITY, -dy * ROTATE_SENSITIVITY, dist);
      commitView(cameraNodeId, next, setProps);
    } else {
      const view = Camera3D.fromProps(props);
      const withPitch = { ...view, pitch: state.pitch };
      const f = forwardOf(withPitch.yaw, withPitch.pitch);
      // 相机基向量：right = cross(f, worldUp)，up = cross(right, f)（worldUp=(0,1,0)）
      const right: Vec3 = [-f[2], 0, f[0]];
      const up: Vec3 = cross(right, f);
      const dist = Math.max(MIN_DIST, distance(view.eye, state.target));
      const k = dist * PAN_SENSITIVITY;
      // 屏幕 +x → right 方向；屏幕 +y（向下）→ -up 方向
      const move: Vec3 = [
        (dx * right[0] - dy * up[0]) * k,
        (dx * right[1] - dy * up[1]) * k,
        (dx * right[2] - dy * up[2]) * k,
      ];
      state.target = [state.target[0] - move[0], state.target[1] - move[1], state.target[2] - move[2]];
      setProps({
        x: view.eye[0] - move[0],
        y: view.eye[1] - move[1],
        z: view.eye[2] - move[2],
      });
    }
    e.preventDefault();
  };

  const onPointerUp = (e: PointerEvent): void => {
    dragging = null;
    try {
      canvas.releasePointerCapture(e.pointerId);
    } catch {
      // 未捕获时忽略
    }
  };

  const onWheel = (e: WheelEvent): void => {
    if (!orbitEnabled) return;
    const props = getCameraProps();
    if (props === null) return;
    const state = orbitTargetOf(cameraNodeId);
    const view = Camera3D.fromProps(props);
    const dist = Math.max(MIN_DIST, distance(view.eye, state.target));
    const factor = Math.exp(e.deltaY * WHEEL_FACTOR);
    const nextDist = Math.min(MAX_DIST, Math.max(MIN_DIST, dist * factor));
    const withPitch = { ...view, pitch: state.pitch };
    const next = Camera3D.orbit(withPitch, state.target, 0, 0, nextDist);
    commitView(cameraNodeId, next, setProps);
    e.preventDefault();
  };

  const onContextMenu = (e: Event): void => {
    // 右键平移期间屏蔽浏览器菜单
    e.preventDefault();
  };

  const add = <K extends keyof HTMLElementEventMap>(
    type: K,
    listener: (ev: HTMLElementEventMap[K]) => void,
    opts?: boolean | AddEventListenerOptions,
  ): void => {
    canvas.addEventListener(type, listener as EventListener, opts);
  };
  add('pointerdown', onPointerDown);
  add('pointermove', onPointerMove);
  add('pointerup', onPointerUp);
  add('pointercancel', onPointerUp);
  add('wheel', onWheel, { passive: false });
  add('contextmenu', onContextMenu);

  return {
    detach(): void {
      if (detached) return;
      detached = true;
      canvas.removeEventListener('pointerdown', onPointerDown as EventListener);
      canvas.removeEventListener('pointermove', onPointerMove as EventListener);
      canvas.removeEventListener('pointerup', onPointerUp as EventListener);
      canvas.removeEventListener('pointercancel', onPointerUp as EventListener);
      canvas.removeEventListener('wheel', onWheel as EventListener);
      canvas.removeEventListener('contextmenu', onContextMenu as EventListener);
      dragging = null;
    },
  };
}

function distance(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
