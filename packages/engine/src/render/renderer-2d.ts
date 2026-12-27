/**
 * Canvas 2D 场景渲染器 + 位图缓存。
 *
 * 渲染管线（每帧）：
 * 1. 按 devicePixelRatio 设基变换，清屏。
 * 2. 场景背景（纯色 / 背景图拉伸铺满）。
 * 3. sceneType '3d'：画占位文本『3D 模块未启用』后返回（3D 场景正常路径由 module-3d 的渲染器接管）。
 * 4. showGrid：50px 世界网格 + 淡色坐标轴（相机变换下绘制）。
 * 5. 节点按 zIndex 稳定排序绘制：相机变换 → 视口外包围盒剔除 → 平移/旋转/缩放 →
 *    shape 路径（rect/ellipse/triangle/star 五角）或位图（按 size 百分比缩放）；
 *    位图未就绪且无参数化造型时画淡虚线框占位。
 *    蒙皮多部件节点（RenderNode.parts 非空）：逐部件按世界坐标绘制（部件顺序即
 *    绘制顺序，有效 alpha = 对象 alpha × 部件 alpha），跳过对象自身造型。
 * 6. 画中画：主画布右下 200x150 inset（save/clip/translate/scale）逐个渲染 pip 帧，带描边。
 * 7. 覆盖层（说/想气泡）：锚点经主摄像机换算到屏幕，气泡以固定屏幕尺寸绘制（不随摄像机缩放）。
 */
import type { ShapeSpec } from '@failfish-studio/core';
import { Camera2D, type CameraView2D } from '../camera/camera-2d';
import { UI_OVERLAY_VIEW } from '../camera/camera-manager';
import type { Context2D, Point2, RenderFrame, RenderNode, RenderNodePart, RenderOverlay, SceneRenderer } from './renderer';

const DEG2RAD = Math.PI / 180;
const PIP_W = 200;
const PIP_H = 150;
const PIP_INSET = 16;
const PIP_GAP = 12;
const GRID_STEP = 50;
const GRID_MAX_LINES = 400;

/**
 * 位图缓存：assetId → 解码后的位图。
 * get() 未就绪时返回 null 并异步触发 createImageBitmap，完成后下一帧即可见；
 * 解码失败静默标记（不再重试），dispose 可重复调用。
 */
export class BitmapCache {
  private ready = new Map<string, CanvasImageSource>();
  private pending = new Set<string>();
  private failed = new Set<string>();

  get(assetId: string, data: Uint8Array | Blob | null | undefined): CanvasImageSource | null {
    if (assetId.length === 0) return null;
    const cached = this.ready.get(assetId);
    if (cached !== undefined) return cached;
    if (this.pending.has(assetId) || this.failed.has(assetId)) return null;
    if (data === null || data === undefined) return null;
    if (data instanceof Blob) {
      if (data.size === 0) return null;
    } else if (data.byteLength === 0) {
      return null;
    }
    if (typeof createImageBitmap !== 'function') {
      this.failed.add(assetId); // 当前环境不支持位图解码
      return null;
    }
    this.pending.add(assetId);
    // slice() 产生 Uint8Array<ArrayBuffer>（BlobPart 需要），同时与外部 buffer 解耦
    const blob = data instanceof Blob ? data : new Blob([data.slice()]);
    createImageBitmap(blob)
      .then((bmp) => {
        this.ready.set(assetId, bmp);
      })
      .catch(() => {
        this.failed.add(assetId); // 解码失败只影响该资源，静默回退
      })
      .finally(() => {
        this.pending.delete(assetId);
      });
    return null;
  }

  /** 丢弃全部缓存与状态（幂等）。 */
  dispose(): void {
    this.ready.clear();
    this.pending.clear();
    this.failed.clear();
  }
}

/** Canvas 2D 渲染器（HTMLCanvasElement 与 OffscreenCanvas 通用）。 */
export class CanvasRenderer2D implements SceneRenderer {
  /** 上一帧绘制调用数（性能面板统计） */
  drawCalls = 0;

  private readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  private readonly bitmapCache: BitmapCache | null;
  private ctx: Context2D | null;
  private width = 480;
  private height = 360;
  private dpr = 1;

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas, bitmapCache?: BitmapCache) {
    this.canvas = canvas;
    this.bitmapCache = bitmapCache ?? null;
    // 两种宿主环境的 getContext('2d') 类型不同，分别窄化后合并
    this.ctx =
      typeof HTMLCanvasElement !== 'undefined' && canvas instanceof HTMLCanvasElement
        ? canvas.getContext('2d')
        : (canvas as OffscreenCanvas).getContext('2d');
  }

  /** 逻辑尺寸（CSS 像素）与 devicePixelRatio；尺寸未变化时跳过（避免清空画布状态）。 */
  resize(w: number, h: number, dpr: number): void {
    const nw = Math.max(1, Math.round(w));
    const nh = Math.max(1, Math.round(h));
    const nd = dpr > 0 ? dpr : 1;
    const bw = Math.round(nw * nd);
    const bh = Math.round(nh * nd);
    // 早退必须连同画布后备存储一起校验：默认构造（480×360×1）可能从未写入 canvas
    if (this.width === nw && this.height === nh && this.dpr === nd && this.canvas.width === bw && this.canvas.height === bh) return;
    this.width = nw;
    this.height = nh;
    this.dpr = nd;
    if (this.canvas.width !== bw) this.canvas.width = bw;
    if (this.canvas.height !== bh) this.canvas.height = bh;
  }

  render(frame: RenderFrame): void {
    const c = this.ctx;
    if (c === null) return;
    this.drawCalls = 0;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.clearRect(0, 0, this.width, this.height);
    this.drawBackground(frame);
    if (frame.scene.sceneType === '3d') {
      this.draw3DPlaceholder();
      return;
    }
    const view = frame.view2d ?? UI_OVERLAY_VIEW;
    if (frame.showGrid) this.drawGrid(view);
    this.drawNodes(frame, view);
    this.drawPipFrames(frame);
    this.drawOverlays(frame, view);
  }

  /** 释放资源与位图缓存（幂等）。 */
  dispose(): void {
    this.ctx = null;
    this.bitmapCache?.dispose();
  }

  // ---------- 背景 ----------

  private drawBackground(frame: RenderFrame): void {
    const c = this.ctx;
    if (c === null) return;
    const bg = frame.scene.background;
    if (bg.kind === 'asset' && frame.backgroundImage != null) {
      c.drawImage(frame.backgroundImage, 0, 0, this.width, this.height);
    } else {
      const color = bg.kind === 'color' && bg.color !== undefined ? bg.color : '#ffffff';
      c.fillStyle = color;
      c.fillRect(0, 0, this.width, this.height);
    }
    this.drawCalls++;
  }

  // ---------- 网格 ----------

  private drawGrid(view: CameraView2D): void {
    const c = this.ctx;
    if (c === null) return;
    const corners: Point2[] = [
      Camera2D.screenToWorld(view, this.width, this.height, { x: 0, y: 0 }),
      Camera2D.screenToWorld(view, this.width, this.height, { x: this.width, y: 0 }),
      Camera2D.screenToWorld(view, this.width, this.height, { x: 0, y: this.height }),
      Camera2D.screenToWorld(view, this.width, this.height, { x: this.width, y: this.height }),
    ];
    const minX = Math.min(corners[0].x, corners[1].x, corners[2].x, corners[3].x);
    const maxX = Math.max(corners[0].x, corners[1].x, corners[2].x, corners[3].x);
    const minY = Math.min(corners[0].y, corners[1].y, corners[2].y, corners[3].y);
    const maxY = Math.max(corners[0].y, corners[1].y, corners[2].y, corners[3].y);
    // 视野过大时跳过，防止海量线段
    if ((maxX - minX) / GRID_STEP > GRID_MAX_LINES || (maxY - minY) / GRID_STEP > GRID_MAX_LINES) return;

    c.save();
    Camera2D.applyToCanvas(c, view, this.width, this.height);
    c.lineWidth = 1 / Math.max(0.01, view.zoom > 0 ? view.zoom : 1);
    c.strokeStyle = 'rgba(0, 0, 0, 0.08)';
    c.beginPath();
    for (let x = Math.ceil(minX / GRID_STEP) * GRID_STEP; x <= maxX; x += GRID_STEP) {
      c.moveTo(x, minY);
      c.lineTo(x, maxY);
    }
    for (let y = Math.ceil(minY / GRID_STEP) * GRID_STEP; y <= maxY; y += GRID_STEP) {
      c.moveTo(minX, y);
      c.lineTo(maxX, y);
    }
    c.stroke();
    // 坐标轴略深
    c.strokeStyle = 'rgba(0, 0, 0, 0.22)';
    c.beginPath();
    c.moveTo(minX, 0);
    c.lineTo(maxX, 0);
    c.moveTo(0, minY);
    c.lineTo(0, maxY);
    c.stroke();
    c.restore();
    this.drawCalls += 2;
  }

  // ---------- 节点 ----------

  private drawNodes(frame: RenderFrame, view: CameraView2D): void {
    const c = this.ctx;
    if (c === null) return;
    const nodes = [...frame.nodes].sort((a, b) => a.zIndex - b.zIndex);
    c.save();
    Camera2D.applyToCanvas(c, view, this.width, this.height);
    for (const node of nodes) {
      if (!node.visible) continue;
      if (this.cullNode(node, view)) continue;
      this.drawNode(node);
    }
    c.restore();
  }

  /** 简单包围盒剔除：节点包围圆换算到屏幕空间后与视口求交；部件节点按部件包围（可散布在对象变换之外）。 */
  private cullNode(node: RenderNode, view: CameraView2D): boolean {
    if (node.parts !== undefined && node.parts.length > 0) return this.cullPartsNode(node, view);
    const effSx = Math.abs((node.scaleX * node.size) / 100);
    const effSy = Math.abs((node.scaleY * node.size) / 100);
    const radius = 0.5 * Math.hypot(node.width * effSx, node.height * effSy);
    const zoom = view.zoom > 0 ? view.zoom : 1;
    const center = Camera2D.worldToScreen(view, this.width, this.height, { x: node.worldX, y: node.worldY });
    const screenR = radius * zoom;
    return center.x < -screenR || center.x > this.width + screenR || center.y < -screenR || center.y > this.height + screenR;
  }

  /** 部件包围剔除：任一部件与视口相交即不剔除（全部在视口外才剔除）。 */
  private cullPartsNode(node: RenderNode, view: CameraView2D): boolean {
    const zoom = view.zoom > 0 ? view.zoom : 1;
    for (const part of node.parts!) {
      const w = part.bitmap?.w ?? part.width ?? 0;
      const h = part.bitmap?.h ?? part.height ?? 0;
      const radius = 0.5 * Math.hypot(w * Math.abs(part.scaleX), h * Math.abs(part.scaleY));
      const center = Camera2D.worldToScreen(view, this.width, this.height, { x: part.x, y: part.y });
      const screenR = radius * zoom;
      const off =
        center.x < -screenR || center.x > this.width + screenR || center.y < -screenR || center.y > this.height + screenR;
      if (!off) return false;
    }
    return true;
  }

  private drawNode(node: RenderNode): void {
    const c = this.ctx;
    if (c === null) return;
    // 蒙皮多部件：逐部件绘制（部件顺序即绘制顺序），跳过对象自身造型
    if (node.parts !== undefined && node.parts.length > 0) {
      this.drawCalls += drawNodePartsTo(c, node);
      return;
    }
    c.save();
    c.translate(node.worldX, node.worldY);
    c.rotate(node.rotation * DEG2RAD);
    // 造型尺寸百分比与对象缩放叠乘；0 缩放做退化保护避免画布矩阵奇异
    const effSx = (node.scaleX * node.size) / 100;
    const effSy = (node.scaleY * node.size) / 100;
    c.scale(effSx === 0 ? 1e-6 : effSx, effSy === 0 ? 1e-6 : effSy);
    if (node.alpha < 1) c.globalAlpha = Math.min(Math.max(node.alpha, 0), 1);
    if (node.bitmap !== undefined) {
      c.drawImage(node.bitmap.source, -node.bitmap.w / 2, -node.bitmap.h / 2, node.bitmap.w, node.bitmap.h);
      this.drawCalls++;
    } else if (node.shape !== undefined && node.width > 0 && node.height > 0) {
      this.drawShape(node.shape, node.width, node.height);
      this.drawCalls++;
    } else if (node.width > 0 && node.height > 0) {
      // 位图未就绪且无参数化造型：淡虚线框占位
      c.strokeStyle = 'rgba(0, 0, 0, 0.18)';
      c.lineWidth = 2;
      c.setLineDash([6, 6]);
      c.strokeRect(-node.width / 2, -node.height / 2, node.width, node.height);
      c.setLineDash([]);
      this.drawCalls++;
    }
    c.restore();
  }

  private drawShape(shape: ShapeSpec, w: number, h: number): void {
    const c = this.ctx;
    if (c === null) return;
    drawShapeTo(c, shape, w, h);
  }

  // ---------- 画中画 ----------

  private drawPipFrames(frame: RenderFrame): void {
    const c = this.ctx;
    if (c === null) return;
    for (let i = 0; i < frame.pip.length; i++) {
      const px = this.width - PIP_INSET - PIP_W - i * (PIP_W + PIP_GAP);
      if (px < PIP_GAP) break; // 画布放不下的 PiP 不画
      const py = this.height - PIP_INSET - PIP_H;
      const pipFrame = frame.pip[i];
      if (pipFrame === undefined) continue;
      c.save();
      c.beginPath();
      c.rect(px, py, PIP_W, PIP_H);
      c.clip();
      const s = Math.min(PIP_W / this.width, PIP_H / this.height);
      const ox = (PIP_W - this.width * s) / 2;
      const oy = (PIP_H - this.height * s) / 2;
      c.translate(px + ox, py + oy);
      c.scale(s, s);
      this.drawBackground(pipFrame);
      if (pipFrame.scene.sceneType === '3d') this.draw3DPlaceholder();
      else this.drawNodes(pipFrame, pipFrame.view2d ?? UI_OVERLAY_VIEW);
      c.restore();
      // 描边
      c.strokeStyle = 'rgba(15, 23, 42, 0.55)';
      c.lineWidth = 1.5;
      c.strokeRect(px + 0.75, py + 0.75, PIP_W - 1.5, PIP_H - 1.5);
      this.drawCalls += 2;
    }
  }

  // ---------- 覆盖层（说/想气泡） ----------

  private drawOverlays(frame: RenderFrame, view: CameraView2D): void {
    const c = this.ctx;
    if (c === null || frame.overlays.length === 0) return;
    for (const overlay of frame.overlays) {
      const anchor = Camera2D.worldToScreen(view, this.width, this.height, { x: overlay.x, y: overlay.y });
      this.drawBubble(anchor, overlay);
    }
  }

  private drawBubble(anchor: Point2, overlay: RenderOverlay): void {
    const c = this.ctx;
    if (c === null) return;
    const fontSize = 14;
    const lineH = 18;
    const padX = 12;
    const padY = 9;
    const radius = 9;
    c.font = `${fontSize}px system-ui, sans-serif`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    const lines = this.wrapText(overlay.text, Math.min(this.width * 0.45, 240), 6);
    if (lines.length === 0) return;
    let textW = 40;
    for (const line of lines) textW = Math.max(textW, c.measureText(line).width);
    const bw = Math.min(textW + padX * 2, Math.max(60, this.width - 8));
    const bh = lines.length * lineH + padY * 2;
    const bx = Math.min(Math.max(anchor.x - bw * 0.3, 4), Math.max(4, this.width - bw - 4));
    let by = anchor.y - 16 - bh;
    let below = false;
    if (by < 4) {
      // 上方放不下：移到锚点下方
      by = Math.min(anchor.y + 16, Math.max(4, this.height - bh - 4));
      below = true;
    }

    // 气泡体
    this.roundedRectPath(bx, by, bw, bh, radius);
    c.fillStyle = '#ffffff';
    c.fill();
    c.strokeStyle = 'rgba(15, 23, 42, 0.35)';
    c.lineWidth = 1;
    c.stroke();

    // 尾巴
    const tailX = Math.min(Math.max(anchor.x, bx + radius + 8), bx + bw - radius - 8);
    if (overlay.bubbleKind === 'say') {
      const inner = below ? by + 1 : by + bh - 1;
      c.beginPath();
      c.moveTo(tailX - 9, inner);
      c.lineTo(tailX + 9, inner);
      c.lineTo(anchor.x, anchor.y);
      c.closePath();
      c.fillStyle = '#ffffff';
      c.fill();
      // 只描两条侧边，避免描出与气泡体的接缝
      c.beginPath();
      c.moveTo(tailX - 9, inner);
      c.lineTo(anchor.x, anchor.y);
      c.lineTo(tailX + 9, inner);
      c.stroke();
    } else {
      // 想：一串渐小的泡泡圈尾巴
      let cx = bx + bw * 0.3;
      let cy = below ? by - 6 : by + bh + 6;
      const radii = [4, 3, 2.2];
      for (const r of radii) {
        c.beginPath();
        c.arc(cx, cy, r, 0, Math.PI * 2);
        c.fillStyle = '#ffffff';
        c.fill();
        c.strokeStyle = 'rgba(15, 23, 42, 0.35)';
        c.stroke();
        const dx = anchor.x - cx;
        const dy = anchor.y - cy;
        const len = Math.hypot(dx, dy);
        if (len <= 12 + r) break;
        cx += (dx / len) * 11;
        cy += (dy / len) * 11;
      }
    }

    // 文字
    c.fillStyle = '#3d4452';
    for (let i = 0; i < lines.length; i++) {
      c.fillText(lines[i], bx + bw / 2, by + padY + (i + 0.5) * lineH);
    }
    this.drawCalls++;
  }

  /** 按空格折行；超长行硬保留；超过 maxLines 截断加省略号。 */
  private wrapText(text: string, maxWidth: number, maxLines: number): string[] {
    const c = this.ctx;
    if (c === null) return [];
    const normalized = text.replace(/\s+/g, ' ').trim();
    if (normalized.length === 0) return [];
    const words = normalized.split(' ');
    const lines: string[] = [];
    let current = '';
    for (const word of words) {
      const candidate = current.length > 0 ? `${current} ${word}` : word;
      if (current.length === 0 || c.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current.length > 0) lines.push(current);
    if (lines.length > maxLines) {
      const kept = lines.slice(0, maxLines);
      kept[maxLines - 1] = `${kept[maxLines - 1]}…`;
      return kept;
    }
    return lines;
  }

  private roundedRectPath(x: number, y: number, w: number, h: number, r: number): void {
    const c = this.ctx;
    if (c === null) return;
    const rr = Math.min(r, w / 2, h / 2);
    c.beginPath();
    c.moveTo(x + rr, y);
    c.lineTo(x + w - rr, y);
    c.arcTo(x + w, y, x + w, y + rr, rr);
    c.lineTo(x + w, y + h - rr);
    c.arcTo(x + w, y + h, x + w - rr, y + h, rr);
    c.lineTo(x + rr, y + h);
    c.arcTo(x, y + h, x, y + h - rr, rr);
    c.lineTo(x, y + rr);
    c.arcTo(x, y, x + rr, y, rr);
    c.closePath();
  }

  // ---------- 3D 占位 ----------

  private draw3DPlaceholder(): void {
    const c = this.ctx;
    if (c === null) return;
    const size = Math.max(14, Math.min(24, this.width / 20));
    c.font = `bold ${size}px system-ui, sans-serif`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = 'rgba(71, 78, 93, 0.8)';
    c.fillText('3D 模块未启用', this.width / 2, this.height / 2);
    this.drawCalls++;
  }
}

// ---------- 可测绘制纯函数（节点造型 / 蒙皮部件共用） ----------

/** 参数化造型填充与描边（本地坐标：中心原点）。 */
function drawShapeTo(c: Context2D, shape: ShapeSpec, w: number, h: number): void {
  shapePathTo(c, shape, w, h);
  c.fillStyle = shape.fill;
  c.fill();
  if (shape.stroke !== undefined && shape.strokeWidth !== undefined && shape.strokeWidth > 0) {
    c.lineWidth = shape.strokeWidth;
    c.strokeStyle = shape.stroke;
    c.stroke();
  }
}

/** 造型路径（本地坐标：中心原点，+y 向上——因为已在相机变换的翻转空间内）。 */
function shapePathTo(c: Context2D, shape: ShapeSpec, w: number, h: number): void {
  const hw = w / 2;
  const hh = h / 2;
  switch (shape.kind) {
    case 'rect':
      c.beginPath();
      c.rect(-hw, -hh, w, h);
      break;
    case 'ellipse':
      c.beginPath();
      c.ellipse(0, 0, hw, hh, 0, 0, Math.PI * 2);
      break;
    case 'triangle':
      c.beginPath();
      c.moveTo(0, hh);
      c.lineTo(-hw, -hh);
      c.lineTo(hw, -hh);
      c.closePath();
      break;
    case 'star': {
      const outer = Math.min(hw, hh);
      const inner = outer * 0.382; // 正五角星内接比
      c.beginPath();
      for (let i = 0; i < 10; i++) {
        const ang = Math.PI / 2 + (i * Math.PI) / 5; // 从正上方起笔
        const r = i % 2 === 0 ? outer : inner;
        const px = Math.cos(ang) * r;
        const py = Math.sin(ang) * r;
        if (i === 0) c.moveTo(px, py);
        else c.lineTo(px, py);
      }
      c.closePath();
      break;
    }
  }
}

/**
 * 蒙皮多部件绘制（导出供测试）：按 parts 数组顺序逐部件绘制（部件顺序即绘制顺序），
 * 直接使用部件的世界坐标（相机变换空间内，不经对象自身变换）；
 * 有效透明度 = 对象 alpha × 部件 alpha；位图未就绪且无 shape 时画淡虚线占位框。
 * 返回本次绘制调用数（parts 为 undefined/空返回 0，调用方应走默认单造型路径）。
 */
export function drawNodePartsTo(c: Context2D, node: RenderNode): number {
  if (node.parts === undefined) return 0;
  let calls = 0;
  for (const part of node.parts) {
    c.save();
    c.translate(part.x, part.y);
    c.rotate(part.rotation * DEG2RAD);
    // 0 缩放做退化保护避免画布矩阵奇异（与对象造型路径同款约定）
    const sx = part.scaleX === 0 ? 1e-6 : part.scaleX;
    const sy = part.scaleY === 0 ? 1e-6 : part.scaleY;
    c.scale(sx, sy);
    const alpha = Math.min(Math.max(node.alpha * (part.alpha ?? 1), 0), 1);
    if (alpha < 1) c.globalAlpha = alpha;
    calls += drawPartCostume(c, part);
    c.restore();
  }
  return calls;
}

/** 单部件造型：位图 → shape → 淡虚线占位框（尺寸未知则不画）；返回是否产生绘制调用。 */
function drawPartCostume(c: Context2D, part: RenderNodePart): number {
  if (part.bitmap !== undefined) {
    c.drawImage(part.bitmap.source, -part.bitmap.w / 2, -part.bitmap.h / 2, part.bitmap.w, part.bitmap.h);
    return 1;
  }
  const w = part.width ?? 0;
  const h = part.height ?? 0;
  if (w <= 0 || h <= 0) return 0;
  if (part.shape !== undefined) {
    drawShapeTo(c, part.shape, w, h);
    return 1;
  }
  // 位图未就绪且无参数化造型：淡虚线框占位（与对象造型路径同款）
  c.strokeStyle = 'rgba(0, 0, 0, 0.18)';
  c.lineWidth = 2;
  c.setLineDash([6, 6]);
  c.strokeRect(-w / 2, -h / 2, w, h);
  c.setLineDash([]);
  return 1;
}
