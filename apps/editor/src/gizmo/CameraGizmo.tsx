/**
 * 摄像机 gizmo 覆盖层（叠加在舞台画布之上）：
 * - 显示条件：选中节点为摄像机（useProjectStore.selectedNodeId → doc.nodes[type==='camera']）
 *   且运行时未运行（vm.running !== true，经 vm 'started'/'stopped' 事件响应）。
 * - 覆盖层 fixed 对齐舞台画布可视矩形（rAF 逐帧跟踪，覆盖 CSS 缩放 / 全屏 / 分栏拖动）；
 *   pointer-events 仅手柄与顶部徽标。SVG 坐标 = 画布逻辑像素 × 可视缩放 k。
 * - 手柄：中心十字（拖动改 props.x/y，世界增量按当前视图换算——摄像机即视图时
 *   仍保持「抓取的世界点跟随指针」）；顶部旋转点（绕中心改 props.rotation，
 *   Shift 吸附 15° 步进）；四角方块（按到中心距离比例改 props.zoom，0.05–20）；
 *   视口边界虚线框 = 该摄像机可见世界范围投影（非激活视图时即「取景框」）。
 * - 拖动：Pointer Events + setPointerCapture；修改经 apply('调整摄像机',
 *   updateCameraProps)（历史 400ms 同名合并），rAF 节流每帧至多一次 apply；
 *   Esc 回滚拖动起点 props 快照。触屏命中区 44×44（视觉小、命中大）。
 * - 键盘微调（方向键 1 / Shift=10）由 camera-gizmo.ts 的 registerCameraGizmo 安装的
 *   window 监听处理（选中摄像机且未运行时生效，与舞台面板是否在前台无关）。
 * - 顶部徽标：当前摄像机名 + 前后切换箭头（同场景多摄像机时循环 setActiveCamera）。
 */
import { isCameraNode } from '@failfish-studio/core';
import { Camera2D, type CameraView2D } from '@failfish-studio/engine';
import { useProjectStore } from '@failfish-studio/editor';
import { cx, Icon } from '@failfish-studio/ui';
import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { useRuntime, type RuntimeHandle } from '../runtime/editor-runtime';
import {
  applyCameraDrag,
  cameraFrameCorners,
  deriveCameraGizmo,
  resolveStageView,
  switchSceneCamera,
} from './camera-gizmo';

// ---------- 视觉 / 命中常量（视觉 px；命中直径 44） ----------

const HIT_RADIUS = 22;
const ROTATE_DIST = 44;
const CROSS_ARM = 7;
const CORNER_SIZE = 9;
const ROTATE_DOT = 4.5;
const ZOOM_MIN = 0.05;
const ZOOM_MAX = 20;
const SNAP_DEG = 15;

interface Pt {
  x: number;
  y: number;
}

interface DragOrigin {
  x: number;
  y: number;
  rotation: number;
  zoom: number;
}

type Drag =
  | { kind: 'move'; cameraId: string; pointerId: number; origin: DragOrigin; startWorld: Pt }
  | { kind: 'rotate'; cameraId: string; pointerId: number; origin: DragOrigin; center: Pt; startAngle: number }
  | { kind: 'zoom'; cameraId: string; pointerId: number; origin: DragOrigin; center: Pt; startDist: number };

interface PointerSample {
  clientX: number;
  clientY: number;
  shiftKey: boolean;
}

/** 拖动回调读取的最新几何（渲染期镜像写入 ref）。 */
interface GizmoGeo {
  view: CameraView2D;
  stageW: number;
  stageH: number;
  /** 可视 px / 画布逻辑 px */
  k: number;
  rectLeft: number;
  rectTop: number;
  rectW: number;
  rectH: number;
  /** 摄像机中心（画布逻辑坐标） */
  center: Pt;
}

export interface CameraGizmoProps {
  canvas: HTMLCanvasElement | null;
}

// ---------- 工具 ----------

function toLogical(p: PointerSample, geo: GizmoGeo): Pt {
  return {
    x: ((p.clientX - geo.rectLeft) * geo.stageW) / Math.max(1, geo.rectW),
    y: ((p.clientY - geo.rectTop) * geo.stageH) / Math.max(1, geo.rectH),
  };
}

/** 画布逻辑坐标 → 数学角（度，y 翻转为上、逆时针为正）。 */
function angleDeg(p: Pt, center: Pt): number {
  return (Math.atan2(-(p.y - center.y), p.x - center.x) * 180) / Math.PI;
}

function normalizeDeg(deg: number): number {
  return (((deg + 180) % 360) + 360) % 360 - 180;
}

function round(value: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

/** vm.running 的响应式镜像：init/dispose（useRuntime）+ started/stopped 事件驱动。 */
function useVmRunning(rt: RuntimeHandle | null): boolean {
  const [running, setRunning] = useState<boolean>(() => rt !== null && rt.vm.running);
  useEffect(() => {
    if (rt === null) {
      setRunning(false);
      return;
    }
    setRunning(rt.vm.running);
    const offStarted = rt.vm.events.on('started', () => setRunning(true));
    const offStopped = rt.vm.events.on('stopped', () => setRunning(false));
    return () => {
      offStarted();
      offStopped();
    };
  }, [rt]);
  return running;
}

/** 画布可视矩形跟踪（rAF 逐帧测量；仅 active 时运行；变化 >0.5px 才更新）。 */
function useCanvasRect(canvas: HTMLCanvasElement | null, active: boolean): DOMRect | null {
  const [rect, setRect] = useState<DOMRect | null>(null);
  useEffect(() => {
    if (canvas === null || !active) {
      setRect(null);
      return;
    }
    let raf = 0;
    let last: DOMRect | null = null;
    const changed = (r: DOMRect): boolean =>
      last === null ||
      Math.abs(r.left - last.left) > 0.5 ||
      Math.abs(r.top - last.top) > 0.5 ||
      Math.abs(r.width - last.width) > 0.5 ||
      Math.abs(r.height - last.height) > 0.5;
    const tick = (): void => {
      const r = canvas.getBoundingClientRect();
      if (changed(r)) {
        last = r;
        setRect(r);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [canvas, active]);
  return rect;
}

// ---------- 组件 ----------

export function CameraGizmo({ canvas }: CameraGizmoProps): ReactNode {
  const doc = useProjectStore((s) => s.doc);
  const selectedNodeId = useProjectStore((s) => s.selectedNodeId);
  const rt = useRuntime();
  const running = useVmRunning(rt);

  const info = doc !== null && selectedNodeId !== null ? deriveCameraGizmo(doc, selectedNodeId) : null;
  const visible = info !== null && !running && canvas !== null;
  const rect = useCanvasRect(canvas, visible);

  const [dragging, setDragging] = useState<Drag['kind'] | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const geoRef = useRef<GizmoGeo | null>(null);
  const pointerRef = useRef<PointerSample | null>(null);
  const rafRef = useRef(0);

  const cameraId = info?.cameraId ?? null;

  // ---------- 几何派生（渲染期计算 + 镜像到 ref 供拖动 rAF 回调读取） ----------

  const stageW = doc?.settings.stageWidth ?? 480;
  const stageH = doc?.settings.stageHeight ?? 360;
  const view = visible && doc !== null ? resolveStageView(doc) : null;
  const k = rect !== null && stageW > 0 ? rect.width / stageW : 1;

  let centerL: Pt | null = null;
  if (view !== null && info !== null && rect !== null) {
    centerL = Camera2D.worldToScreen(view, stageW, stageH, { x: info.camera.props.x, y: info.camera.props.y });
    geoRef.current = {
      view,
      stageW,
      stageH,
      k,
      rectLeft: rect.left,
      rectTop: rect.top,
      rectW: rect.width,
      rectH: rect.height,
      center: centerL,
    };
  } else {
    geoRef.current = null;
  }

  const scale = (p: Pt): Pt => ({ x: p.x * k, y: p.y * k });
  const centerS = centerL !== null ? scale(centerL) : null;
  let rotHandleS: Pt | null = null;
  let framePtsS: Pt[] = [];
  if (view !== null && info !== null && centerL !== null) {
    const radC = (info.camera.props.rotation * Math.PI) / 180;
    const upL = Camera2D.worldToScreen(view, stageW, stageH, {
      x: info.camera.props.x + Math.sin(radC),
      y: info.camera.props.y + Math.cos(radC),
    });
    const ux = upL.x - centerL.x;
    const uy = upL.y - centerL.y;
    const ul = Math.hypot(ux, uy);
    const up = ul > 1e-6 ? { x: ux / ul, y: uy / ul } : { x: 0, y: -1 };
    rotHandleS = centerS !== null ? { x: centerS.x + up.x * ROTATE_DIST, y: centerS.y + up.y * ROTATE_DIST } : null;
    framePtsS = cameraFrameCorners(info.camera, stageW, stageH).map((p) =>
      scale(Camera2D.worldToScreen(view, stageW, stageH, p)),
    );
  }

  // ---------- 拖动处理（全部经 apply('调整摄像机')；rAF 节流每帧一次） ----------

  const processDrag = (): void => {
    const drag = dragRef.current;
    const geo = geoRef.current;
    const p = pointerRef.current;
    if (drag === null || geo === null || p === null) return;
    const d = useProjectStore.getState().doc;
    if (d === null) return;
    const camNode = d.nodes[drag.cameraId];
    if (camNode === undefined || !isCameraNode(camNode)) return;
    const lp = toLogical(p, geo);
    if (drag.kind === 'move') {
      // 世界增量按当前视图换算：抓取的世界点跟随指针（摄像机即视图时同样成立）
      const w = Camera2D.screenToWorld(geo.view, geo.stageW, geo.stageH, lp);
      applyCameraDrag(drag.cameraId, {
        x: camNode.props.x + (drag.startWorld.x - w.x),
        y: camNode.props.y + (drag.startWorld.y - w.y),
      });
      return;
    }
    if (drag.kind === 'rotate') {
      const ang = angleDeg(lp, drag.center);
      let rot = drag.origin.rotation + (drag.startAngle - ang);
      if (p.shiftKey) rot = Math.round(rot / SNAP_DEG) * SNAP_DEG;
      applyCameraDrag(drag.cameraId, { rotation: round(normalizeDeg(rot), 2) });
      return;
    }
    const dist = Math.hypot(lp.x - drag.center.x, lp.y - drag.center.y);
    if (drag.startDist < 2) return;
    const zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, drag.origin.zoom * (dist / drag.startDist)));
    applyCameraDrag(drag.cameraId, { zoom: round(zoom, 4) });
  };

  const scheduleFrame = (): void => {
    if (rafRef.current !== 0) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      processDrag();
    });
  };

  const beginDrag =
    (kind: 'move' | 'rotate' | 'zoom') =>
    (e: ReactPointerEvent<SVGGElement>): void => {
      if (dragRef.current !== null) return;
      const geo = geoRef.current;
      const d = useProjectStore.getState().doc;
      if (geo === null || d === null || cameraId === null) return;
      const camNode = d.nodes[cameraId];
      if (camNode === undefined || !isCameraNode(camNode)) return;
      const origin = {
        x: camNode.props.x,
        y: camNode.props.y,
        rotation: camNode.props.rotation,
        zoom: camNode.props.zoom,
      };
      const lp = toLogical({ clientX: e.clientX, clientY: e.clientY, shiftKey: e.shiftKey }, geo);
      let drag: Drag;
      if (kind === 'move') {
        drag = {
          kind,
          cameraId,
          pointerId: e.pointerId,
          origin,
          startWorld: Camera2D.screenToWorld(geo.view, geo.stageW, geo.stageH, lp),
        };
      } else if (kind === 'rotate') {
        drag = {
          kind,
          cameraId,
          pointerId: e.pointerId,
          origin,
          center: geo.center,
          startAngle: angleDeg(lp, geo.center),
        };
      } else {
        const dist0 = Math.hypot(lp.x - geo.center.x, lp.y - geo.center.y);
        if (dist0 < 2) return;
        drag = { kind, cameraId, pointerId: e.pointerId, origin, center: geo.center, startDist: dist0 };
      }
      e.currentTarget.setPointerCapture(e.pointerId);
      dragRef.current = drag;
      setDragging(kind);
    };

  const onHandlePointerMove = (e: ReactPointerEvent<SVGGElement>): void => {
    const drag = dragRef.current;
    if (drag === null || e.pointerId !== drag.pointerId) return;
    pointerRef.current = { clientX: e.clientX, clientY: e.clientY, shiftKey: e.shiftKey };
    scheduleFrame();
  };

  const endDrag = (e: ReactPointerEvent<SVGGElement>): void => {
    const drag = dragRef.current;
    if (drag === null || e.pointerId !== drag.pointerId) return;
    dragRef.current = null;
    pointerRef.current = null;
    setDragging(null);
  };

  // Esc：回滚拖动起点 props 快照
  useEffect(() => {
    if (dragging === null || cameraId === null) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      const drag = dragRef.current;
      if (drag === null) return;
      dragRef.current = null;
      pointerRef.current = null;
      setDragging(null);
      applyCameraDrag(drag.cameraId, drag.origin);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dragging, cameraId]);

  // 卸载清理：取消挂起的 rAF
  useEffect(
    () => () => {
      if (rafRef.current !== 0) cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
      dragRef.current = null;
    },
    [],
  );

  // ---------- 渲染 ----------

  if (!visible || info === null || rect === null) return null;

  const overlayStyle = { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
  const multi = info.sceneCameras.length > 1;
  const badge = (
    <div className="ff-camgizmo__badge" role="group" aria-label={`摄像机：${info.camera.name}`}>
      <button
        type="button"
        className="ff-camgizmo__nav"
        aria-label="上一个摄像机"
        disabled={!multi}
        onClick={() => switchSceneCamera(info.scene.id, info.cameraId, info.sceneCameras, -1)}
      >
        <Icon name="chevronRight" size={14} className="ff-camgizmo__flip" />
      </button>
      <span className="ff-camgizmo__name" title={info.isActiveOfScene ? `${info.camera.name}（本场景当前视图）` : info.camera.name}>
        {info.camera.name}
        {info.isActiveOfScene ? ' · 视图' : ''}
      </span>
      <button
        type="button"
        className="ff-camgizmo__nav"
        aria-label="下一个摄像机"
        disabled={!multi}
        onClick={() => switchSceneCamera(info.scene.id, info.cameraId, info.sceneCameras, 1)}
      >
        <Icon name="chevronRight" size={14} />
      </button>
    </div>
  );

  // 3D 入口场景等无 2D 视图：只显示徽标（名称 + 切换），不画取景框
  if (view === null || centerS === null || rotHandleS === null) {
    return (
      <div className={cx('ff-camgizmo', dragging !== null && 'ff-camgizmo--dragging')} style={overlayStyle}>
        {badge}
      </div>
    );
  }

  const handleEvents = {
    onPointerMove: onHandlePointerMove,
    onPointerUp: endDrag,
    onPointerCancel: endDrag,
  };

  return (
    <div className={cx('ff-camgizmo', dragging !== null && 'ff-camgizmo--dragging')} style={overlayStyle}>
      <svg
        className="ff-camgizmo__svg"
        role="img"
        aria-label={`调整摄像机 ${info.camera.name}：中心十字移动、顶部圆点旋转（Shift 吸附 15°）、四角方块缩放`}
      >
        {/* 视口边界虚线框（该摄像机可见世界范围投影；非激活视图即「取景框」） */}
        <polygon className="ff-camgizmo__frame" points={framePtsS.map((p) => `${p.x},${p.y}`).join(' ')} />
        {/* 旋转手柄连线 */}
        <line className="ff-camgizmo__line" x1={centerS.x} y1={centerS.y} x2={rotHandleS.x} y2={rotHandleS.y} />
        {/* 中心十字 */}
        <line className="ff-camgizmo__cross" x1={centerS.x - CROSS_ARM} y1={centerS.y} x2={centerS.x + CROSS_ARM} y2={centerS.y} />
        <line className="ff-camgizmo__cross" x1={centerS.x} y1={centerS.y - CROSS_ARM} x2={centerS.x} y2={centerS.y + CROSS_ARM} />
        {/* 中心移动手柄（命中区 44×44，视觉为十字） */}
        <g className="ff-camgizmo__hit" onPointerDown={beginDrag('move')} {...handleEvents}>
          <title>拖动移动摄像机</title>
          <circle cx={centerS.x} cy={centerS.y} r={HIT_RADIUS} fill="transparent" />
        </g>
        {/* 顶部旋转手柄 */}
        <g className="ff-camgizmo__hit" onPointerDown={beginDrag('rotate')} {...handleEvents}>
          <title>拖动旋转摄像机（按住 Shift 吸附 15°）</title>
          <circle cx={rotHandleS.x} cy={rotHandleS.y} r={HIT_RADIUS} fill="transparent" />
          <circle className="ff-camgizmo__marker" cx={rotHandleS.x} cy={rotHandleS.y} r={ROTATE_DOT} />
        </g>
        {/* 四角缩放手柄 */}
        {framePtsS.map((p, i) => (
          <g key={i} className="ff-camgizmo__hit" onPointerDown={beginDrag('zoom')} {...handleEvents}>
            <title>拖动缩放摄像机视野</title>
            <circle cx={p.x} cy={p.y} r={HIT_RADIUS} fill="transparent" />
            <rect
              className="ff-camgizmo__marker"
              x={p.x - CORNER_SIZE / 2}
              y={p.y - CORNER_SIZE / 2}
              width={CORNER_SIZE}
              height={CORNER_SIZE}
            />
          </g>
        ))}
      </svg>
      {badge}
    </div>
  );
}
