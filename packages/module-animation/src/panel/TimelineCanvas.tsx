/**
 * 时间线画布（canvas 自绘，横向只渲染可视时间窗）：
 * - 左侧骨骼标签列（按父级深度缩进）+ 每骨一条轨道行
 * - 关键帧菱形点：拖动改 t（拖动过程画幽灵位，松手 onCommitKeyTime 落档）
 * - 顶部时间标尺：拖动播放头（onSeek 实时回调）；双指捏合 / 滚轮缩放时间轴
 * - 双击空轨道在时刻插入关键帧（onInsertKey）；双击关键帧选中（右侧检查器编辑）
 * - 键盘：←/→ 微调选中关键帧 t（Shift 步进 1ms，默认 10ms）；Delete 删除选中关键帧
 *
 * 交互态全部走 pointer events + setPointerCapture（触屏 / 鼠标一致）。
 * 播放头高频刷新经 TimelineCanvasHandle.seek（不触发 React 渲染）。
 */
import { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type {
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
  Ref,
} from 'react';
import type { AnimationClip, SkeletonData } from '../model';

export interface KeySelection {
  boneId: string;
  index: number;
}

export interface TimelineCanvasHandle {
  /** 更新播放头位置（毫秒）并重绘 —— 播放循环每帧调用，不走 React state */
  seek(ms: number): void;
  redraw(): void;
}

export interface TimelineCanvasProps {
  skeleton: SkeletonData;
  clip: AnimationClip;
  playheadMs: number;
  selectedBoneId: string | null;
  selectedKey: KeySelection | null;
  onSeek(ms: number): void;
  onSelectBone(boneId: string | null): void;
  onSelectKey(sel: KeySelection | null): void;
  onCommitKeyTime(boneId: string, index: number, tMs: number): void;
  onInsertKey(boneId: string, tMs: number): void;
  onDeleteKey(sel: KeySelection): void;
  ref?: Ref<TimelineCanvasHandle>;
}

const LABEL_W = 104;
const RULER_H = 26;
const ROW_H = 30;
const MIN_PX_PER_MS = 0.02;
const MAX_PX_PER_MS = 2;
const KEY_HIT_PX = 8;

type DragMode =
  | { kind: 'none' }
  | { kind: 'playhead' }
  | { kind: 'key'; boneId: string; index: number; ghostMs: number }
  | { kind: 'pan'; startX: number; startScrollMs: number };

interface PointerState {
  id: number;
  x: number;
  y: number;
}

function depthOf(bone: SkeletonData['bones'][number], byId: Map<string, SkeletonData['bones'][number]>): number {
  let depth = 0;
  let cursor = bone.parentId;
  const guard = new Set<string>([bone.id]);
  while (cursor !== null && !guard.has(cursor)) {
    guard.add(cursor);
    depth += 1;
    cursor = byId.get(cursor)?.parentId ?? null;
  }
  return depth;
}

/** 标尺刻度步长（毫秒）：让相邻刻度线距 ≥ 64px */
function tickStep(pxPerMs: number): number {
  const steps = [1, 2, 5, 10, 25, 50, 100, 250, 500, 1000, 2000, 5000, 10000];
  return steps.find((s) => s * pxPerMs >= 64) ?? 20000;
}

const clamp = (v: number, min: number, max: number): number => (v < min ? min : v > max ? max : v);
const clampMs = (v: number, duration: number): number => clamp(v, 0, duration);

export function TimelineCanvas(props: TimelineCanvasProps): ReactNode {
  const {
    skeleton,
    clip,
    playheadMs,
    selectedBoneId,
    selectedKey,
    onSeek,
    onSelectBone,
    onSelectKey,
    onCommitKeyTime,
    onInsertKey,
    onDeleteKey,
    ref,
  } = props;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [pxPerMs, setPxPerMs] = useState(0.12);
  const [scrollMs, setScrollMs] = useState(0);
  const dragRef = useRef<DragMode>({ kind: 'none' });
  const pointersRef = useRef(new Map<number, PointerState>());
  const pinchRef = useRef<{ dist: number; pxPerMs: number; centerMs: number } | null>(null);
  const playheadRef = useRef(playheadMs);
  const viewRef = useRef({ pxPerMs, scrollMs });
  viewRef.current = { pxPerMs, scrollMs };

  const duration = Math.max(1, clip.durationMs);

  const xToTime = useCallback((x: number): number => {
    const { pxPerMs: scale, scrollMs: scroll } = viewRef.current;
    return (x - LABEL_W) / scale + scroll;
  }, []);

  // ---------- 绘制 ----------

  const draw = useCallback((): void => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const cssW = canvas.clientWidth;
    const cssH = canvas.clientHeight;
    if (cssW <= 0 || cssH <= 0) return;
    const dpr = typeof window !== 'undefined' && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
    const width = Math.round(cssW * dpr);
    const height = Math.round(cssH * dpr);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const ctx = canvas.getContext('2d');
    if (ctx === null) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const { pxPerMs: scale, scrollMs: scroll } = viewRef.current;
    const trackX = (t: number): number => LABEL_W + (t - scroll) * scale;

    const css = typeof window !== 'undefined' ? window.getComputedStyle(canvas) : null;
    const color = (name: string, fallback: string): string => {
      const v = css === null ? '' : css.getPropertyValue(name).trim();
      return v === '' ? fallback : v;
    };
    const cText = color('--ff-text', '#1e293b');
    const cMuted = color('--ff-text-muted', '#64748b');
    const cBorder = color('--ff-border', '#cbd5e1');
    const cSurface = color('--ff-surface', '#ffffff');
    const cHover = color('--ff-surface-hover', 'rgba(0,0,0,0.05)');
    const cAccent = color('--ff-accent', '#3b82f6');

    // 背景
    ctx.fillStyle = cSurface;
    ctx.fillRect(0, 0, cssW, cssH);

    // 片段时长区域之外遮暗
    const durX = trackX(duration);
    ctx.fillStyle = 'rgba(100,116,139,0.10)';
    if (durX < cssW) ctx.fillRect(Math.max(LABEL_W, durX), RULER_H, cssW - Math.max(LABEL_W, durX), cssH - RULER_H);

    // 行分隔线与标签列底色
    ctx.strokeStyle = cBorder;
    ctx.lineWidth = 1;
    for (let i = 0; i <= skeleton.bones.length; i++) {
      const y = RULER_H + i * ROW_H;
      ctx.beginPath();
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(cssW, y + 0.5);
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(100,116,139,0.06)';
    ctx.fillRect(0, RULER_H, LABEL_W, cssH - RULER_H);
    ctx.strokeStyle = cBorder;
    ctx.beginPath();
    ctx.moveTo(LABEL_W + 0.5, RULER_H);
    ctx.lineTo(LABEL_W + 0.5, cssH);
    ctx.stroke();

    // 选中骨行高亮
    if (selectedBoneId !== null) {
      const row = skeleton.bones.findIndex((b) => b.id === selectedBoneId);
      if (row >= 0) {
        ctx.fillStyle = cHover;
        ctx.fillRect(0, RULER_H + row * ROW_H, cssW, ROW_H);
      }
    }

    // 时间网格 + 标尺刻度
    const step = tickStep(scale);
    const firstTick = Math.floor(scroll / step) * step;
    const lastTick = scroll + (cssW - LABEL_W) / scale;
    ctx.font = '10px system-ui, sans-serif';
    for (let t = firstTick; t <= lastTick + step; t += step) {
      if (t < 0) continue;
      const x = trackX(t);
      if (x < LABEL_W - 1 || x > cssW) continue;
      ctx.strokeStyle = 'rgba(100,116,139,0.25)';
      ctx.beginPath();
      ctx.moveTo(x + 0.5, RULER_H);
      ctx.lineTo(x + 0.5, cssH);
      ctx.stroke();
      ctx.fillStyle = cMuted;
      const label = t >= 1000 ? `${Math.round(t) / 1000}s` : `${Math.round(t)}`;
      ctx.fillText(label, x + 3, 16);
    }

    // 骨骼标签（父级深度缩进；有关键帧的加粗色）
    const byId = new Map(skeleton.bones.map((b) => [b.id, b]));
    ctx.font = '11px system-ui, sans-serif';
    skeleton.bones.forEach((bone, i) => {
      const y = RULER_H + i * ROW_H + ROW_H / 2;
      const tracked = clip.tracks.some((tr) => tr.boneId === bone.id && tr.keys.length > 0);
      ctx.fillStyle = tracked ? cText : cMuted;
      const indent = 8 + depthOf(bone, byId) * 12;
      ctx.fillText(bone.name, indent, y + 4);
      if (selectedBoneId === bone.id) {
        ctx.fillStyle = cAccent;
        ctx.fillRect(2, y - ROW_H / 2 + 4, 3, ROW_H - 8);
      }
    });

    // 关键帧菱形（只画可视时间窗）
    const drawDiamond = (cx: number, cy: number, r: number, fill: string, ring: boolean): void => {
      ctx.beginPath();
      ctx.moveTo(cx, cy - r);
      ctx.lineTo(cx + r, cy);
      ctx.lineTo(cx, cy + r);
      ctx.lineTo(cx - r, cy);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      if (ring) {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    };

    clip.tracks.forEach((track) => {
      const row = skeleton.bones.findIndex((b) => b.id === track.boneId);
      if (row < 0) return;
      const cy = RULER_H + row * ROW_H + ROW_H / 2;
      track.keys.forEach((key, ki) => {
        const selected = selectedKey !== null && selectedKey.boneId === track.boneId && selectedKey.index === ki;
        const x = trackX(key.t);
        if (x < LABEL_W - KEY_HIT_PX || x > cssW + KEY_HIT_PX) return;
        drawDiamond(x, cy, selected ? 7 : 5.5, selected ? cAccent : '#ff6680', selected);
      });
    });

    // 拖动中的幽灵关键帧
    const drag = dragRef.current;
    if (drag.kind === 'key') {
      const row = skeleton.bones.findIndex((b) => b.id === drag.boneId);
      if (row >= 0) {
        const cy = RULER_H + row * ROW_H + ROW_H / 2;
        const x = trackX(drag.ghostMs);
        if (x >= LABEL_W - KEY_HIT_PX && x <= cssW + KEY_HIT_PX) {
          ctx.globalAlpha = 0.55;
          drawDiamond(x, cy, 7, '#ff6680', false);
          ctx.globalAlpha = 1;
        }
      }
    }

    // 播放头
    const phX = trackX(playheadRef.current);
    if (phX >= LABEL_W - 2 && phX <= cssW + 2) {
      ctx.strokeStyle = '#ff6680';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(phX, RULER_H - 6);
      ctx.lineTo(phX, cssH);
      ctx.stroke();
      ctx.fillStyle = '#ff6680';
      ctx.beginPath();
      ctx.moveTo(phX - 6, RULER_H - 12);
      ctx.lineTo(phX + 6, RULER_H - 12);
      ctx.lineTo(phX, RULER_H - 2);
      ctx.closePath();
      ctx.fill();
    }
  }, [skeleton, clip, duration, selectedBoneId, selectedKey]);

  useEffect(() => {
    draw();
  }, [draw, pxPerMs, scrollMs, playheadMs]);

  // 外部传入的 playheadMs 变化时同步（播放循环走 seek 不触发本 effect）
  useEffect(() => {
    playheadRef.current = playheadMs;
  }, [playheadMs]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const ro = new ResizeObserver(() => draw());
    const target = canvas.parentElement ?? canvas;
    ro.observe(target);
    return () => ro.disconnect();
  }, [draw]);

  useImperativeHandle(
    ref,
    (): TimelineCanvasHandle => ({
      seek: (ms: number) => {
        playheadRef.current = ms;
        draw();
      },
      redraw: draw,
    }),
    [draw],
  );

  // ---------- 命中 ----------

  const hitKey = useCallback(
    (x: number, y: number): KeySelection | null => {
      const row = Math.floor((y - RULER_H) / ROW_H);
      if (row < 0 || row >= skeleton.bones.length) return null;
      const bone = skeleton.bones[row];
      if (bone === undefined) return null;
      const track = clip.tracks.find((tr) => tr.boneId === bone.id);
      if (track === undefined) return null;
      const cy = RULER_H + row * ROW_H + ROW_H / 2;
      if (Math.abs(y - cy) > KEY_HIT_PX) return null;
      const t = xToTime(x);
      let best = -1;
      let bestDist = Infinity;
      track.keys.forEach((key, ki) => {
        const dist = Math.abs(key.t - t);
        if (dist * viewRef.current.pxPerMs <= KEY_HIT_PX && dist < bestDist) {
          best = ki;
          bestDist = dist;
        }
      });
      return best >= 0 ? { boneId: bone.id, index: best } : null;
    },
    [skeleton, clip, xToTime],
  );

  const rowAt = useCallback(
    (y: number): string | null => {
      const row = Math.floor((y - RULER_H) / ROW_H);
      const bone = row >= 0 && row < skeleton.bones.length ? skeleton.bones[row] : undefined;
      return bone === undefined ? null : bone.id;
    },
    [skeleton],
  );

  // ---------- 指针交互 ----------

  const onPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>): void => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    pointersRef.current.set(e.pointerId, { id: e.pointerId, x, y });
    canvas.setPointerCapture(e.pointerId);
    if (pointersRef.current.size === 2) {
      // 双指捏合缩放
      const [p1, p2] = [...pointersRef.current.values()];
      pinchRef.current = {
        dist: Math.max(8, Math.abs(p2.x - p1.x)),
        pxPerMs: viewRef.current.pxPerMs,
        centerMs: xToTime((p1.x + p2.x) / 2),
      };
      dragRef.current = { kind: 'none' };
      return;
    }
    if (x < LABEL_W) {
      const boneId = rowAt(y);
      onSelectBone(boneId);
      if (boneId === null) onSelectKey(null);
      return;
    }
    if (y < RULER_H) {
      dragRef.current = { kind: 'playhead' };
      onSeek(clampMs(xToTime(x), duration));
      return;
    }
    const hit = hitKey(x, y);
    if (hit !== null) {
      onSelectBone(hit.boneId);
      onSelectKey(hit);
      const t = clip.tracks.find((tr) => tr.boneId === hit.boneId)?.keys[hit.index]?.t ?? 0;
      dragRef.current = { kind: 'key', boneId: hit.boneId, index: hit.index, ghostMs: t };
      return;
    }
    dragRef.current = { kind: 'pan', startX: x, startScrollMs: viewRef.current.scrollMs };
    onSelectBone(rowAt(y));
    onSelectKey(null);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>): void => {
    if (!pointersRef.current.has(e.pointerId) && dragRef.current.kind === 'none') return;
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (pointersRef.current.has(e.pointerId)) pointersRef.current.set(e.pointerId, { id: e.pointerId, x, y });

    if (pinchRef.current !== null && pointersRef.current.size >= 2) {
      const [p1, p2] = [...pointersRef.current.values()];
      const dist = Math.max(8, Math.abs(p2.x - p1.x));
      const pinch = pinchRef.current;
      const next = clamp(pinch.pxPerMs * (dist / pinch.dist), MIN_PX_PER_MS, MAX_PX_PER_MS);
      setPxPerMs(next);
      // 围绕捏合中心缩放：保持中心时间点不动
      setScrollMs(Math.max(0, pinch.centerMs - ((p1.x + p2.x) / 2 - LABEL_W) / next));
      return;
    }

    const drag = dragRef.current;
    if (drag.kind === 'playhead') {
      onSeek(clampMs(xToTime(x), duration));
    } else if (drag.kind === 'key') {
      drag.ghostMs = clampMs(Math.round(xToTime(x)), duration);
      draw();
    } else if (drag.kind === 'pan') {
      const deltaMs = (drag.startX - x) / viewRef.current.pxPerMs;
      setScrollMs(Math.max(0, drag.startScrollMs + deltaMs));
    }
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLCanvasElement>): void => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) pinchRef.current = null;
    const drag = dragRef.current;
    if (drag.kind === 'key') onCommitKeyTime(drag.boneId, drag.index, Math.round(drag.ghostMs));
    dragRef.current = { kind: 'none' };
  };

  const onDoubleClick = (e: ReactMouseEvent<HTMLCanvasElement>): void => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (x <= LABEL_W || y < RULER_H) return;
    const hit = hitKey(x, y);
    if (hit !== null) {
      onSelectBone(hit.boneId);
      onSelectKey(hit); // 双击关键帧 → 右侧检查器编辑值与 easing
      return;
    }
    const boneId = rowAt(y);
    if (boneId !== null) onInsertKey(boneId, clampMs(Math.round(xToTime(x)), duration));
  };

  // ---------- 滚轮 / 键盘 ----------

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      if (e.shiftKey) {
        setScrollMs((prev) => Math.max(0, prev + (e.deltaY + e.deltaX) / viewRef.current.pxPerMs));
        return;
      }
      const atMs = xToTime(x);
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      const next = clamp(viewRef.current.pxPerMs * factor, MIN_PX_PER_MS, MAX_PX_PER_MS);
      setPxPerMs(next);
      if (x > LABEL_W) setScrollMs(Math.max(0, atMs - (x - LABEL_W) / next));
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [xToTime]);

  const onKeyDown = (e: ReactKeyboardEvent<HTMLCanvasElement>): void => {
    if (selectedKey === null) return;
    const track = clip.tracks.find((tr) => tr.boneId === selectedKey.boneId);
    const key = track?.keys[selectedKey.index];
    if (key === undefined) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const stepMs = e.shiftKey ? 1 : 10;
      const delta = e.key === 'ArrowLeft' ? -stepMs : stepMs;
      onCommitKeyTime(selectedKey.boneId, selectedKey.index, clampMs(Math.round(key.t + delta), duration));
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      onDeleteKey(selectedKey);
    }
  };

  return (
    <canvas
      ref={canvasRef}
      className="ff-anim__timeline-canvas"
      tabIndex={0}
      role="application"
      aria-label="动画时间线：拖动关键帧菱形调整时间，拖动标尺播放头，滚轮缩放，双指捏合缩放"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={onDoubleClick}
      onKeyDown={onKeyDown}
    />
  );
}
