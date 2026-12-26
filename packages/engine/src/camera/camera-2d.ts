/**
 * 2D 摄像机数学。
 *
 * 坐标系约定：
 * - 世界坐标：舞台中心为原点 (0, 0)，+x 向右、+y 向上，单位为舞台逻辑像素
 *   （doc.settings.stageWidth/stageHeight 对应的坐标系）。
 * - 画布坐标：左上为原点，+x 向右、+y 向下（canvas 2D 原生）。
 * - rotation 单位为度，逆时针为正（世界空间中）。
 * - zoom：1 个世界单位 = zoom 个画布像素；zoom 1 即舞台原始比例。
 */
import type { CameraProps } from '@failfish-studio/core';
import type { Context2D, Point2 } from '../render/renderer';

const DEG2RAD = Math.PI / 180;

export interface CameraView2D {
  /** 相机中心的世界坐标 */
  x: number;
  y: number;
  zoom: number;
  /** 旋转角（度，逆时针为正，旋转世界绕相机中心） */
  rotation: number;
}

export class Camera2D {
  static readonly DEFAULT_VIEW: Readonly<CameraView2D> = { x: 0, y: 0, zoom: 1, rotation: 0 };

  /** 从 CameraNode.props 生成视图。stageW/stageH 为预留参数（供按舞台尺寸归一化 zoom 的扩展）。 */
  static fromProps(props: CameraProps, stageW: number, stageH: number): CameraView2D {
    void stageW;
    void stageH;
    return {
      x: props.x,
      y: props.y,
      zoom: props.zoom > 0 ? props.zoom : 1,
      rotation: props.rotation,
    };
  }

  /**
   * 把世界坐标系装到画布上下文上：原点移到舞台中心 → y 翻转向上 → 按 zoom 缩放 →
   * 绕相机中心旋转。只修改变换矩阵，不改其他状态；调用方负责 save/restore。
   */
  static applyToCanvas(ctx: Context2D, view: CameraView2D, stageW: number, stageH: number): void {
    const zoom = view.zoom > 0 ? view.zoom : 1;
    ctx.translate(stageW / 2, stageH / 2);
    ctx.scale(zoom, -zoom);
    ctx.rotate(view.rotation * DEG2RAD);
    ctx.translate(-view.x, -view.y);
  }

  /**
   * 指数平滑跟随目标。
   *
   * smoothing 语义与 CameraProps.followSmoothing 一致：0 = 硬跟随，1 = 永不到达，
   * 即「每帧（60fps 基准）保留 smoothing 比例的剩余距离」：
   * alpha = 1 - smoothing^(dt * 60)，等价于标准指数平滑的帧率无关形式。
   * dtMs 单位毫秒；bounds 非空时对相机中心做边界钳制。
   */
  static follow(
    target: Point2 | null,
    view: CameraView2D,
    smoothing: number,
    dtMs: number,
    bounds: CameraProps['bounds'],
  ): CameraView2D {
    if (target === null) return { ...view };
    const s = Math.min(Math.max(smoothing, 0), 1);
    const dt = Math.max(0, dtMs) / 1000;
    const alpha = 1 - Math.pow(s, dt * 60);
    let x = view.x + (target.x - view.x) * alpha;
    let y = view.y + (target.y - view.y) * alpha;
    if (bounds !== null && bounds !== undefined) {
      if (bounds.minX !== undefined) x = Math.max(bounds.minX, x);
      if (bounds.maxX !== undefined) x = Math.min(bounds.maxX, x);
      if (bounds.minY !== undefined) y = Math.max(bounds.minY, y);
      if (bounds.maxY !== undefined) y = Math.min(bounds.maxY, y);
    }
    return { ...view, x, y };
  }

  /** 世界坐标 → 画布坐标（逻辑像素，左上原点） */
  static worldToScreen(view: CameraView2D, stageW: number, stageH: number, p: Point2): Point2 {
    const zoom = view.zoom > 0 ? view.zoom : 1;
    const rad = view.rotation * DEG2RAD;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const dx = p.x - view.x;
    const dy = p.y - view.y;
    const rx = dx * cos - dy * sin;
    const ry = dx * sin + dy * cos;
    return { x: stageW / 2 + zoom * rx, y: stageH / 2 - zoom * ry };
  }

  /** 画布坐标（逻辑像素，左上原点）→ 世界坐标 */
  static screenToWorld(view: CameraView2D, stageW: number, stageH: number, p: Point2): Point2 {
    const zoom = view.zoom > 0 ? view.zoom : 1;
    const rad = view.rotation * DEG2RAD;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const rx = (p.x - stageW / 2) / zoom;
    const ry = (stageH / 2 - p.y) / zoom;
    return {
      x: view.x + rx * cos + ry * sin,
      y: view.y - rx * sin + ry * cos,
    };
  }
}
