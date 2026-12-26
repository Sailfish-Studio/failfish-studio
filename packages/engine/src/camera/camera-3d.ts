/**
 * 3D 摄像机数学。
 *
 * 坐标系约定：右手系，+X 右、+Y 上、+Z 朝向观察者；相机 yaw=0 时看向 -Z。
 * - yaw：绕 +Y 轴（右手方向）的水平角，单位弧度。
 * - pitch：俯仰角，单位弧度；正值抬头。orbit/thirdPerson 内部限制在 ±90° 以内避免万向锁。
 * - fov：垂直视场角，单位度（与 CameraProps.fov 一致，projectionMatrix 内部转弧度）。
 * - orthoSize：正交投影半高（世界单位），可见高度 = 2·orthoSize，宽度按 aspect 扩展。
 * - CameraProps.rotation 映射为 yaw（度 → 弧度）；props 没有俯仰字段，fromProps 的 pitch 恒为 0。
 */
import type { CameraProps } from '@failfish-studio/core';
import { lookAt, ortho, perspective, type Mat4, type Vec3 } from '../math/mat4';

const DEG2RAD = Math.PI / 180;

export interface CameraView3D {
  /** 相机位置（世界坐标） */
  eye: Vec3;
  yaw: number;
  pitch: number;
  fov: number;
  near: number;
  far: number;
  ortho: boolean;
  orthoSize: number;
}

/** 由 yaw/pitch 求前向单位向量（右手系，+Y 上；yaw=0、pitch=0 时指向 -Z） */
export function forwardOf(yaw: number, pitch: number): Vec3 {
  const cp = Math.cos(pitch);
  return [-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp];
}

export class Camera3D {
  static fromProps(props: CameraProps): CameraView3D {
    return {
      eye: [props.x, props.y, props.z],
      yaw: props.rotation * DEG2RAD,
      pitch: 0,
      fov: props.fov,
      near: props.near,
      far: props.far,
      ortho: props.projection === 'orthographic',
      orthoSize: props.orthographicSize,
    };
  }

  /** 视图矩阵（world → view）：lookAt(eye, eye + forward(yaw, pitch), up)。 */
  static viewMatrix(view: CameraView3D): Mat4 {
    const f = forwardOf(view.yaw, view.pitch);
    // 前向与默认上向量近似平行时换用 +Z 作为上向量，避免退化
    const up: Vec3 = Math.abs(f[1]) > 0.999 ? [0, 0, 1] : [0, 1, 0];
    const center: Vec3 = [view.eye[0] + f[0], view.eye[1] + f[1], view.eye[2] + f[2]];
    return lookAt(view.eye, center, up);
  }

  /** 投影矩阵（view → clip）。aspect = 宽/高；正交时 orthoSize 为半高。 */
  static projectionMatrix(view: CameraView3D, aspect: number): Mat4 {
    if (view.ortho) {
      const halfH = view.orthoSize > 0 ? view.orthoSize : 1;
      const halfW = halfH * aspect;
      return ortho(-halfW, halfW, -halfH, halfH, view.near, view.far);
    }
    return perspective(view.fov * DEG2RAD, aspect, view.near, view.far);
  }

  /**
   * 球面环绕：在当前环绕角的基础上绕 target 追加 dYaw/dPitch，并把距离设为 dist，
   * 相机始终朝向 target（环绕角即相机的 yaw/pitch）。
   */
  static orbit(view: CameraView3D, target: Vec3, dYaw: number, dPitch: number, dist: number): CameraView3D {
    const ox = view.eye[0] - target[0];
    const oy = view.eye[1] - target[1];
    const oz = view.eye[2] - target[2];
    const len = Math.hypot(ox, oy, oz);
    // 当前视线方向（eye → target），与 forwardOf 同一参数化
    const fx = len > 1e-9 ? -ox / len : 0;
    const fy = len > 1e-9 ? -oy / len : -1;
    const fz = len > 1e-9 ? -oz / len : 0;
    let pitch = Math.asin(Math.min(1, Math.max(-1, fy)));
    let yaw = Math.atan2(-fx, -fz);
    yaw += dYaw;
    pitch = Math.min(Math.PI / 2 - 0.001, Math.max(-Math.PI / 2 + 0.001, pitch + dPitch));
    const f = forwardOf(yaw, pitch);
    const d = dist > 0 ? dist : 0.001;
    return {
      ...view,
      eye: [target[0] - d * f[0], target[1] - d * f[1], target[2] - d * f[2]],
      yaw,
      pitch,
    };
  }

  /** 第一人称预设：保持视点位置与水平朝向，视线放平，宽视场、近裁剪面贴近眼睛。 */
  static firstPerson(view: CameraView3D): CameraView3D {
    return { ...view, pitch: 0, fov: 70, near: 0.05, far: 1000 };
  }

  /** 第三人称预设：沿当前视线方向退到 targetPos 后方 dist 处，朝向保持对准目标。 */
  static thirdPerson(view: CameraView3D, targetPos: Vec3, dist: number): CameraView3D {
    const f = forwardOf(view.yaw, view.pitch);
    const d = dist > 0 ? dist : 1;
    return {
      ...view,
      eye: [targetPos[0] - d * f[0], targetPos[1] - d * f[1], targetPos[2] - d * f[2]],
    };
  }
}
