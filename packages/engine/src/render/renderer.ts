/**
 * 渲染层公共契约：RenderNode / RenderOverlay / RenderFrame / SceneRenderer。
 * 渲染器只消费本模块描述的帧数据，不接触工程文档与 VM。
 * 另含命中检测纯函数（nodeHitAt / partHitAt）：拾取与绘制共用同一套
 * 节点/部件变换约定（世界坐标逆变换到本地，矩形包围判定）。
 */
import type { ProjectDoc, SceneNode, ShapeSpec } from '@failfish-studio/core';
import type { CameraView2D } from '../camera/camera-2d';
import type { CameraView3D } from '../camera/camera-3d';

const DEG2RAD = Math.PI / 180;

/** Canvas 2D 上下文（HTML 与 Offscreen 两种宿主环境的公共形状） */
export type Context2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export interface Point2 {
  x: number;
  y: number;
}

export interface RenderNodeBitmap {
  /** 已解码的位图（来自 BitmapCache） */
  source: CanvasImageSource;
  /** 绘制用的逻辑宽高（世界单位） */
  w: number;
  h: number;
}

/**
 * 蒙皮多部件渲染的单部件快照（世界坐标，直接在相机变换空间绘制、不经对象自身变换）。
 * 部件由 part provider（module-animation 等）按骨骼位姿算出，部件顺序即绘制顺序。
 */
export interface RenderNodePart {
  /** 参数化造型（部件引用无资源造型时存在） */
  shape?: ShapeSpec;
  /** 位图造型（图片资源已解码时存在；未就绪时缺失，用 width/height 画占位框） */
  bitmap?: RenderNodeBitmap;
  /** shape 部件的逻辑宽高（位图部件尺寸在 bitmap.w/h；占位框也用） */
  width?: number;
  height?: number;
  x: number;
  y: number;
  /** 旋转（度，逆时针为正，与 RenderNode.rotation 同约定） */
  rotation: number;
  scaleX: number;
  scaleY: number;
  /** 0..1 部件透明度；有效透明度 = 对象 alpha × 部件 alpha */
  alpha?: number;
}

/** 2D 渲染节点：一帧内某个可绘制对象的全部快照（世界坐标） */
export interface RenderNode {
  id: string;
  name: string;
  /** 世界坐标（舞台中心为原点，+x 右、+y 上） */
  worldX: number;
  worldY: number;
  /** 旋转（度，逆时针为正） */
  rotation: number;
  scaleX: number;
  scaleY: number;
  /** 造型尺寸百分比（100 = 原始大小） */
  size: number;
  /** 造型逻辑尺寸（本地坐标，用于 shape 绘制、占位框与命中检测） */
  width: number;
  height: number;
  visible: boolean;
  zIndex: number;
  /** 1 = 不透明；ghost 特效映射为透明度 */
  alpha: number;
  /** 参数化造型（无 assetId 的造型） */
  shape?: ShapeSpec;
  /** 位图造型（图片资源已解码时存在） */
  bitmap?: RenderNodeBitmap;
  /**
   * 蒙皮多部件（非空时渲染器逐部件绘制、跳过对象自身造型）。
   * 由 SceneRuntime 调 part provider 填充；undefined/空数组走原单造型路径。
   */
  parts?: RenderNodePart[];
  say: { text: string; kind: 'say' | 'think' } | null;
}

/** 覆盖层（说/想气泡等），坐标为世界坐标，由渲染器换算到屏幕后以固定尺寸绘制 */
export interface RenderOverlay {
  kind: 'say';
  /** 气泡锚点（世界坐标，通常为说话对象顶部） */
  x: number;
  y: number;
  text: string;
  bubbleKind: 'say' | 'think';
}

/** 一帧的完整绘制描述 */
export interface RenderFrame {
  scene: SceneNode;
  nodes: RenderNode[];
  /** 2D 视图；缺省时按 UI_OVERLAY_VIEW（中心原点、zoom 1）绘制 */
  view2d?: CameraView2D;
  /** 3D 视图（sceneType '3d' 时有效，交给 3D 渲染器） */
  view3d?: CameraView3D;
  /** 画中画帧（同场景其他摄像机视角），由渲染器以小视口呈现 */
  pip: RenderFrame[];
  overlays: RenderOverlay[];
  showGrid: boolean;
  /** 工程文档引用：3D 渲染器遍历自定义节点（mesh/light 等）用；2D 路径可忽略 */
  doc?: ProjectDoc;
  /** 场景背景图（运行时经 BitmapCache 解析；未就绪为 null） */
  backgroundImage?: CanvasImageSource | null;
}

/** 场景渲染器接口（2D canvas 实现 / module-3d 的 WebGL 实现） */
export interface SceneRenderer {
  /** 上一帧绘制调用数（可选；性能面板统计用） */
  drawCalls?: number;
  /** 逻辑尺寸 w/h（CSS 像素）与 devicePixelRatio */
  resize(w: number, h: number, dpr: number): void;
  render(frame: RenderFrame): void;
  dispose(): void;
}

// ---------- 命中检测纯函数（拾取与绘制共用变换约定） ----------

/**
 * 世界坐标点是否命中单个蒙皮部件：点经部件逆变换（逆旋转、除缩放）落到
 * 造型矩形内即命中。alpha ≤ 0 的部件（完全透明）不参与命中。
 */
export function partHitAt(part: RenderNodePart, wx: number, wy: number): boolean {
  if ((part.alpha ?? 1) <= 0) return false; // 完全透明部件不可拾取
  if (part.scaleX === 0 || part.scaleY === 0) return false; // 退化缩放无面积
  const w = part.bitmap?.w ?? part.width ?? 0;
  const h = part.bitmap?.h ?? part.height ?? 0;
  if (w <= 0 || h <= 0) return false;
  const rad = part.rotation * DEG2RAD;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = wx - part.x;
  const dy = wy - part.y;
  // 世界 → 部件本地：逆旋转（R(-ρ)）后除以缩放
  const rx = dx * cos + dy * sin;
  const ry = -dx * sin + dy * cos;
  const lx = rx / part.scaleX;
  const ly = ry / part.scaleY;
  const hw = w / 2;
  const hh = h / 2;
  return lx >= -hw && lx <= hw && ly >= -hh && ly <= hh;
}

/**
 * 世界坐标点是否命中节点（不含可见性/zIndex 判断，调用方负责）：
 * - 蒙皮多部件节点：按各部件变换后的矩形逐个命中（部件可散布在对象自身
 *   变换之外，命中任一部件即命中节点）；
 * - 其余节点：按对象造型矩形（对象自身变换：旋转/缩放/大小百分比）。
 */
export function nodeHitAt(node: RenderNode, wx: number, wy: number): boolean {
  if (node.parts !== undefined && node.parts.length > 0) {
    for (const part of node.parts) {
      if (partHitAt(part, wx, wy)) return true;
    }
    return false;
  }
  const effSx = (node.scaleX * node.size) / 100;
  const effSy = (node.scaleY * node.size) / 100;
  if (effSx === 0 || effSy === 0) return false;
  const rad = node.rotation * DEG2RAD;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = wx - node.worldX;
  const dy = wy - node.worldY;
  // 世界 → 本地：逆旋转（R(-ρ)）后除以缩放
  const rx = dx * cos + dy * sin;
  const ry = -dx * sin + dy * cos;
  const lx = rx / effSx;
  const ly = ry / effSy;
  const hw = node.width / 2;
  const hh = node.height / 2;
  return lx >= -hw && lx <= hw && ly >= -hh && ly <= hh;
}
