/**
 * 场景运行时：rAF 主循环 + VM 步进 + 摄像机更新 + RenderFrame 组装 + 渲染分发。
 *
 * 帧循环（tick）：
 *   vm.step(budget) → cameraManager.update → 组装 entryScene 的 RenderFrame → renderer.render
 * - fps 节流至 doc.settings.fps（rAF 时间戳判定，超过即跳过）。
 * - turbo 模式下 VM 每帧预算 12ms；普通模式单帧步进（1ms 预算，具体节流由 VM 的 yield 决定）。
 * - RenderFrame 的节点来自「场景后代对象 ∪ 活动克隆」：文档对象优先取 targets 中的运行时值，
 *   VM 未物化时回退节点静态值；克隆叠加在其源对象之后（同 zIndex 时绘制在上层）。
 * - sceneType '3d'：若 module-3d 通过 setScene3DRenderer 注册了工厂，则该帧交给 3D 渲染器；
 *   否则由 2D 渲染器画『3D 模块未启用』占位。
 * - 蒙皮多部件：若 module-animation 通过 setPartProvider 注册了部件 provider，对象节点
 *   组装时回调取 RenderNodePart[]（世界坐标）挂到 RenderNode.parts；null/异常回退默认单造型。
 * - stats 为滑动窗口（60 帧）均值，onFrame 每帧回调快照给调试器/性能面板。
 */
import {
  isObjectNode,
  isSceneNode,
  sceneOf,
  type Costume,
  type ObjectNode,
  type ProjectDoc,
  type ProjectNode,
  type SceneNode,
  type TargetApi,
} from '@failfish-studio/core';
import { CameraManager, UI_OVERLAY_VIEW, type SceneCameras } from '../camera/camera-manager';
import { BitmapCache, CanvasRenderer2D } from '../render/renderer-2d';
import type { RenderFrame, RenderNode, RenderNodeBitmap, RenderNodePart, RenderOverlay, SceneRenderer } from '../render/renderer';
import { childNodesByParent, composeWorldTransform, type WorldTransform } from '../render/scene-props';

/**
 * VM 最小结构契约（引擎按鸭子类型使用；core 的 VirtualMachine 天然满足）。
 * 引擎不 import core 的 VM 实现，避免对并行开发中的模块产生编译耦合。
 */
export interface VMLike {
  /** 按帧预算步进（协作式：线程 yield 或预算耗尽即返回） */
  step(frameBudgetMs: number): void;
  /** 全部活动目标（含原始与克隆） */
  targets(): readonly TargetApi[];
  running: boolean;
  metrics: { threadsAlive: number; lastStepMs: number; blockTimes: Map<string, { count: number; totalMs: number }> };
}

export interface SceneRuntimeOptions {
  vm: VMLike;
  getDoc: () => ProjectDoc;
  /** 位图缓存（缺省时运行时自建并在 dispose 时释放） */
  bitmapCache?: BitmapCache;
}

export interface RuntimeStats {
  fps: number;
  frameMs: number;
  stepMs: number;
  renderMs: number;
  drawCalls: number;
}

export type FrameCallback = (stats: Readonly<RuntimeStats>) => void;

type Scene3DRendererFactory = (canvas: HTMLCanvasElement | OffscreenCanvas) => SceneRenderer;

let scene3DRendererFactory: Scene3DRendererFactory | null = null;

/** 注册 3D 场景渲染器工厂（module-3d 启用时调用）。 */
export function setScene3DRenderer(factory: Scene3DRendererFactory): void {
  scene3DRendererFactory = factory;
}

/** 卸载 3D 场景渲染器工厂（module-3d 卸载时调用）。 */
export function clearScene3DRenderer(): void {
  scene3DRendererFactory = null;
}

// ---------- 部件 provider（蒙皮多部件渲染；模式仿照 setScene3DRenderer） ----------

/**
 * 部件位图解析器：assetId → 已解码位图（含造型逻辑宽高）。
 * 由 SceneRuntime 按对象节点的造型表包装 BitmapCache 提供；未收录的 assetId /
 * 位图未就绪时返回 null（provider 可让该部件先画占位框）。
 */
export interface PartBitmapResolver {
  get(assetId: string): RenderNodeBitmap | null;
}

/**
 * 部件 provider：为一个对象节点计算蒙皮多部件（世界坐标）。
 * 返回 null 或空数组 → 该对象走默认单造型路径；抛错由 SceneRuntime 隔离
 * （console.error 一次后静默回退默认路径，不影响其余对象与帧循环）。
 */
export type PartProvider = (
  doc: ProjectDoc,
  node: ObjectNode,
  target: TargetApi | null,
  bitmaps: PartBitmapResolver,
) => RenderNodePart[] | null;

let partProvider: PartProvider | null = null;
let partProviderErrored = false;

/** 注册部件 provider（module-animation 等蒙皮模块启用时调用；传 null 等同 clear）。 */
export function setPartProvider(provider: PartProvider | null): void {
  partProvider = provider;
  partProviderErrored = false;
}

/** 卸载部件 provider（模块 dispose 时调用）。 */
export function clearPartProvider(): void {
  partProvider = null;
  partProviderErrored = false;
}

const TURBO_STEP_BUDGET_MS = 12;
const NORMAL_STEP_BUDGET_MS = 1;
const STATS_WINDOW = 60;

function pushStat(arr: number[], v: number): void {
  arr.push(v);
  if (arr.length > STATS_WINDOW) arr.shift();
}

function avgStat(arr: number[]): number {
  if (arr.length === 0) return 0;
  let sum = 0;
  for (const v of arr) sum += v;
  return sum / arr.length;
}

export class SceneRuntime {
  readonly bitmapCache: BitmapCache;
  /** 滑动窗口均值统计（每渲染帧更新一次） */
  readonly stats: RuntimeStats = { fps: 0, frameMs: 0, stepMs: 0, renderMs: 0, drawCalls: 0 };
  /** 是否绘制世界网格与坐标轴（调试开关，编辑器/性能面板可改） */
  showGrid = false;

  private readonly vm: VMLike;
  private readonly getDoc: () => ProjectDoc;
  private readonly ownsBitmapCache: boolean;
  private readonly cameraManager = new CameraManager();
  private canvas: HTMLCanvasElement | OffscreenCanvas | null = null;
  private renderer2D: CanvasRenderer2D | null = null;
  private renderer3D: SceneRenderer | null = null;
  private sized3D = { w: -1, h: -1, dpr: -1 };
  private width = 480;
  private height = 360;
  private dpr = 1;
  private running = false;
  private rafId = 0;
  private lastFrameAt = 0;
  private readonly frameCallbacks = new Set<FrameCallback>();
  private statFrameMs: number[] = [];
  private statStepMs: number[] = [];
  private statRenderMs: number[] = [];
  private statDrawCalls: number[] = [];
  private frameStamps: number[] = [];
  private lastDrawCalls = 0;
  private builtFrame: RenderFrame | null = null;

  constructor(opts: SceneRuntimeOptions) {
    this.vm = opts.vm;
    this.getDoc = opts.getDoc;
    this.ownsBitmapCache = opts.bitmapCache === undefined;
    this.bitmapCache = opts.bitmapCache ?? new BitmapCache();
  }

  /** 最近一帧的渲染数据（编辑器做指针命中检测等用途）；未渲染过为 null。 */
  get currentFrame(): RenderFrame | null {
    return this.builtFrame;
  }

  /** 挂接画布并创建 2D 渲染器（重复 attach 会先释放旧渲染器）。 */
  attach(canvas: HTMLCanvasElement | OffscreenCanvas): void {
    this.renderer2D?.dispose();
    this.renderer3D?.dispose();
    this.renderer3D = null;
    this.sized3D = { w: -1, h: -1, dpr: -1 };
    this.canvas = canvas;
    this.renderer2D = new CanvasRenderer2D(canvas, this.bitmapCache);
    this.resize(this.width, this.height);
  }

  /** 设置舞台逻辑尺寸（CSS 像素）；devicePixelRatio 自动读取 window。 */
  resize(w: number, h: number): void {
    this.width = Math.max(1, Math.round(w));
    this.height = Math.max(1, Math.round(h));
    this.dpr = typeof window !== 'undefined' && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
    this.renderer2D?.resize(this.width, this.height, this.dpr);
    if (this.renderer3D !== null) {
      this.renderer3D.resize(this.width, this.height, this.dpr);
      this.sized3D = { w: this.width, h: this.height, dpr: this.dpr };
    }
  }

  /** 启动 rAF 帧循环（幂等）。 */
  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastFrameAt = 0;
    this.rafId = requestAnimationFrame(this.tick);
  }

  /** 停止帧循环（幂等）。 */
  stop(): void {
    this.running = false;
    if (this.rafId !== 0) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  /** 注册每帧统计回调，返回取消函数。 */
  onFrame(cb: FrameCallback): () => void {
    this.frameCallbacks.add(cb);
    return () => {
      this.frameCallbacks.delete(cb);
    };
  }

  /** 停止循环、释放渲染器与自建位图缓存（幂等）。 */
  dispose(): void {
    this.stop();
    this.frameCallbacks.clear();
    this.renderer2D?.dispose();
    this.renderer2D = null;
    this.renderer3D?.dispose();
    this.renderer3D = null;
    this.canvas = null;
    this.builtFrame = null;
    if (this.ownsBitmapCache) this.bitmapCache.dispose();
  }

  private tick = (now: number): void => {
    if (!this.running) return;
    this.rafId = requestAnimationFrame(this.tick);

    const doc = this.getDoc();
    // fps 节流：rAF 可能跑得比设定帧率高（如 120Hz 屏），按间隔丢弃
    const fps = Math.max(1, doc.settings.fps > 0 ? doc.settings.fps : 60);
    const interval = 1000 / fps;
    if (this.lastFrameAt > 0 && now - this.lastFrameAt + 0.5 < interval) return;
    const dtMs = this.lastFrameAt > 0 ? Math.min(Math.max(now - this.lastFrameAt, 0), 250) : interval;
    this.lastFrameAt = now;

    const frameStart = performance.now();
    // 1. VM 步进（turbo：12ms 预算；普通：单帧步进）
    const stepStart = performance.now();
    try {
      this.vm.step(doc.settings.turbo ? TURBO_STEP_BUDGET_MS : NORMAL_STEP_BUDGET_MS);
    } catch (err) {
      console.error('[scene-runtime] VM 步进异常', err);
    }
    const stepMs = performance.now() - stepStart;

    // 2. 摄像机
    const targets = this.vm.targets();
    const views = this.cameraManager.update(doc, targets, dtMs);

    // 3. 组装 + 4. 渲染
    let renderMs = 0;
    this.lastDrawCalls = 0;
    const sceneId = doc.entrySceneId ?? doc.rootScenes[0] ?? null;
    const sceneNode: ProjectNode | undefined = sceneId !== null ? doc.nodes[sceneId] : undefined;
    if (this.renderer2D !== null && this.canvas !== null && sceneNode !== undefined && isSceneNode(sceneNode)) {
      const cams: SceneCameras = views.get(sceneNode.id) ?? { view2d: { ...UI_OVERLAY_VIEW }, pip: [] };
      const frame = this.buildFrame(doc, sceneNode, targets, cams);
      this.builtFrame = frame;
      const renderStart = performance.now();
      try {
        this.renderFrame(sceneNode, frame);
      } catch (err) {
        console.error('[scene-runtime] 渲染异常', err);
      }
      renderMs = performance.now() - renderStart;
    } else {
      this.builtFrame = null;
    }

    // 5. 统计
    const frameMs = performance.now() - frameStart;
    this.recordStats(now, frameMs, stepMs, renderMs);
  };

  /** 3D 场景优先用注册的 3D 渲染器（工厂晚于 attach 注册也允许，惰性创建）。 */
  private renderFrame(scene: SceneNode, frame: RenderFrame): void {
    const canvas = this.canvas;
    if (canvas === null) return;
    if (scene.sceneType === '3d' && scene3DRendererFactory !== null) {
      if (this.renderer3D === null) this.renderer3D = scene3DRendererFactory(canvas);
      if (this.sized3D.w !== this.width || this.sized3D.h !== this.height || this.sized3D.dpr !== this.dpr) {
        this.renderer3D.resize(this.width, this.height, this.dpr);
        this.sized3D = { w: this.width, h: this.height, dpr: this.dpr };
      }
      this.renderer3D.render(frame);
      this.lastDrawCalls = this.renderer3D.drawCalls ?? 0;
      return;
    }
    this.renderer2D?.render(frame);
    this.lastDrawCalls = this.renderer2D?.drawCalls ?? 0;
  }

  private buildFrame(
    doc: ProjectDoc,
    scene: SceneNode,
    targets: readonly TargetApi[],
    cams: SceneCameras,
  ): RenderFrame {
    const nodes: RenderNode[] = [];
    const byId = new Map<string, TargetApi>();
    for (const t of targets) {
      if (!t.isClone) byId.set(t.id, t);
    }

    // 1) 场景后代对象（文档静态对象，优先运行时值）
    for (const node of collectSceneObjects(doc, scene.id)) {
      const t = byId.get(node.id) ?? null;
      if (t !== null && !t.exists) continue;
      nodes.push(this.toRenderNode(doc, node, t, composeWorldTransform(doc, node, targets)));
    }

    // 2) 克隆（共享源对象造型，叶子取克隆自身变换）
    for (const t of targets) {
      if (!t.isClone || !t.exists) continue;
      const baseId = t.cloneOf ?? t.id;
      const base: ProjectNode | undefined = doc.nodes[baseId];
      if (base === undefined || !isObjectNode(base)) continue;
      if (sceneOf(doc, baseId)?.id !== scene.id) continue;
      const world = composeWorldTransform(doc, base, targets, {
        x: t.x,
        y: t.y,
        rotation: t.rotation,
        scaleX: t.scaleX,
        scaleY: t.scaleY,
      });
      nodes.push(this.toRenderNode(doc, base, t, world));
    }

    // 覆盖层：锚点在说话对象顶部
    const overlays: RenderOverlay[] = [];
    for (const n of nodes) {
      if (n.say === null) continue;
      overlays.push({
        kind: 'say',
        x: n.worldX,
        y: n.worldY + (Math.abs(n.scaleY * n.size) / 100) * (n.height / 2),
        text: n.say.text,
        bubbleKind: n.say.kind,
      });
    }

    const backgroundImage =
      scene.background.kind === 'asset' && scene.background.assetId !== undefined
        ? this.bitmapCache.get(scene.background.assetId, doc.assets[scene.background.assetId]?.data)
        : null;

    // 画中画：同场景同节点、不同摄像机视图（不重复解析节点）
    const pip: RenderFrame[] = cams.pip.map(
      (p): RenderFrame => ({
        scene,
        nodes,
        view2d: p.view2d,
        view3d: p.view3d,
        pip: [],
        overlays: [],
        showGrid: false,
        backgroundImage,
        doc,
      }),
    );

    return {
      scene,
      nodes,
      view2d: cams.view2d,
      view3d: cams.view3d,
      pip,
      overlays,
      showGrid: this.showGrid,
      backgroundImage,
      doc,
    };
  }

  private toRenderNode(
    doc: ProjectDoc,
    node: ObjectNode,
    t: TargetApi | null,
    world: WorldTransform,
  ): RenderNode {
    const rawIndex = t !== null ? t.costumeIndex : node.costumeIndex;
    const index = Math.min(Math.max(rawIndex, 0), Math.max(0, node.costumes.length - 1));
    const costume: Costume | undefined = node.costumes.length > 0 ? node.costumes[index] : undefined;
    const shape = costume !== undefined && costume.assetId === undefined ? costume.shape : undefined;
    let bitmap: RenderNodeBitmap | undefined;
    if (costume !== undefined && costume.assetId !== undefined) {
      const image = this.bitmapCache.get(costume.assetId, doc.assets[costume.assetId]?.data);
      if (image !== null) bitmap = { source: image, w: costume.width, h: costume.height };
    }
    const ghost: number | undefined = t !== null ? t.effects['ghost'] : undefined;
    const renderNode: RenderNode = {
      id: t !== null ? t.id : node.id,
      name: t !== null ? t.name : node.name,
      worldX: world.x,
      worldY: world.y,
      rotation: world.rotation,
      scaleX: world.scaleX,
      scaleY: world.scaleY,
      size: t !== null ? t.size : 100,
      width: costume?.width ?? 0,
      height: costume?.height ?? 0,
      visible: t !== null ? t.visible : node.visible,
      zIndex: t !== null ? t.zIndex : node.zIndex,
      alpha: ghost === undefined ? 1 : 1 - Math.min(Math.max(ghost, 0), 100) / 100,
      shape,
      bitmap,
      say: t !== null ? t.say : node.say,
    };
    this.attachParts(doc, node, t, renderNode);
    return renderNode;
  }

  /**
   * 蒙皮多部件（v2）：已注册 part provider 且对象可见时，向渲染节点挂 parts
   * （渲染器逐部件绘制、跳过对象自身造型）。provider 返回 null/空数组或抛错
   * （console.error 一次后静默）都走默认路径。
   */
  private attachParts(doc: ProjectDoc, node: ObjectNode, t: TargetApi | null, out: RenderNode): void {
    if (partProvider === null || !out.visible) return;
    try {
      const provided = partProvider(doc, node, t, this.partBitmapResolver(doc, node));
      if (provided !== null && provided.length > 0) out.parts = provided;
    } catch (err) {
      if (!partProviderErrored) {
        partProviderErrored = true;
        console.error('[scene-runtime] 部件 provider 异常，回退默认绘制', err);
      }
    }
  }

  /** 部件位图解析器：assetId → 造型尺寸 + 解码位图（尺寸取自该对象造型表；未收录/未就绪为 null）。 */
  private partBitmapResolver(doc: ProjectDoc, node: ObjectNode): PartBitmapResolver {
    return {
      get: (assetId: string): RenderNodeBitmap | null => {
        const costume = node.costumes.find((c) => c.assetId === assetId);
        if (costume === undefined) return null;
        const image = this.bitmapCache.get(assetId, doc.assets[assetId]?.data);
        if (image === null) return null;
        return { source: image, w: costume.width, h: costume.height };
      },
    };
  }

  private recordStats(now: number, frameMs: number, stepMs: number, renderMs: number): void {
    pushStat(this.statFrameMs, frameMs);
    pushStat(this.statStepMs, stepMs);
    pushStat(this.statRenderMs, renderMs);
    pushStat(this.statDrawCalls, this.lastDrawCalls);
    this.frameStamps.push(now);
    while (this.frameStamps.length > 0 && now - this.frameStamps[0] > 1000) this.frameStamps.shift();
    while (this.frameStamps.length > 240) this.frameStamps.shift();

    this.stats.fps = this.frameStamps.length;
    this.stats.frameMs = avgStat(this.statFrameMs);
    this.stats.stepMs = avgStat(this.statStepMs);
    this.stats.renderMs = avgStat(this.statRenderMs);
    this.stats.drawCalls = avgStat(this.statDrawCalls);

    for (const cb of this.frameCallbacks) {
      try {
        cb({ ...this.stats });
      } catch (err) {
        console.error('[scene-runtime] onFrame 回调异常', err);
      }
    }
  }
}

/** 收集场景后代中的全部对象（按 parentId 层级穿过分组与对象挂接；不进入嵌套场景）。 */
function collectSceneObjects(doc: ProjectDoc, sceneId: string): ObjectNode[] {
  const out: ObjectNode[] = [];
  const index = childNodesByParent(doc);
  const stack: ProjectNode[] = [...(index.get(sceneId) ?? [])];
  const guard = new Set<string>([sceneId]);
  while (stack.length > 0) {
    const node = stack.pop();
    if (node === undefined || guard.has(node.id)) continue;
    guard.add(node.id);
    if (isSceneNode(node)) continue;
    if (isObjectNode(node)) out.push(node);
    const children = index.get(node.id);
    if (children !== undefined) stack.push(...children);
  }
  return out;
}
