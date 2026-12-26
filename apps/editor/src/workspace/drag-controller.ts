/**
 * 统一拖拽与视图控制器（工作区交互核心）。
 *
 * 职责：
 * - 平移：空白处单指/左键拖拽（window 级 move/up 追踪，指针离开元素仍有效）。
 * - 缩放：wheel（ctrl/cmd+wheel 或触控板捏合）围绕光标缩放；shift+wheel 横向平移；
 *   双指捏合（两 pointer 距离比）+ 双指平移（Pointer Events 统一 touch/pen/mouse）。
 * - 积木拾取与拖拽：
 *   * 调色板（PalettePanel 经 drag-bus）：长按 250ms（触屏）或移动超阈值（鼠标/笔）
 *     进入「新建拖拽」；点击（onPick）进入「粘性拖拽」——拖影跟随指针，
 *     下一次在工作区按下即放置，Esc / 点到工作区外取消。
 *   * 脚本中已有积木：pointerdown 在块上（非输入控件）→ 阈值/长按后进入拖拽；
 *     落在调色板区域 = 删除（trash）；空处 = 移动 / 拖出为浮脚本；命中拼接点 = connect*。
 * - 无事务方案：拖拽期间不 apply，落点一次 apply（detach + drop 合并为单次历史记录）；
 *   Esc / 拖到无效区域 = 什么都不做（未提交，无需回滚）。
 * - 吸附：候选点（next / above / branch / input）在 24px 屏幕距离内吸附，
 *   命中时以细高亮条 / 槽位高亮提示。
 *
 * 落点候选项从工作区 DOM 测量（.ff-blockselect[data-block-id]、.ff-block__branch、
 * .ff-block__slot），因此只覆盖已渲染（视口内）的脚本——与 ScriptStack 的视口懒加载配套。
 */
import type { BlockClassDefinition, BlockDefinition, ProjectDoc } from '@failfish-studio/core';
import {
  addBlock,
  chainTail,
  collectSubtree,
  connectBranch,
  connectNext,
  detachBlockChain,
  findScript,
  removeBlock,
  setInput,
} from '@failfish-studio/core';
import { projectActions, useProjectStore, useUiStore } from '@failfish-studio/editor';
import { createBlockFromDef } from './block-factory';
import { resolveBlockDef } from './block-meta';

/** 吸附阈值（屏幕像素） */
const SNAP_RADIUS = 24;
/** 鼠标/笔拖拽启动阈值 */
const MOVE_THRESHOLD = 4;
/** 触屏：长按前移动超过该距离视为滚动/平移，取消拾取 */
const TOUCH_CANCEL_PX = 12;
/** 触屏长按拾取延迟 */
const LONG_PRESS_MS = 250;

export const ZOOM_MIN = 0.25;
export const ZOOM_MAX = 3;

// ---------- 公共类型 ----------

export interface SurfaceContext {
  readonly element: HTMLElement;
  getDoc(): ProjectDoc | null;
  /** 当前脚本编辑目标节点（通常 = 选中节点） */
  getNodeId(): string | null;
  /** 调色板根元素（拖到此处 = 删除）；可能未挂载 */
  paletteRoot(): HTMLElement | null;
}

export type DropTarget =
  | { kind: 'workspace'; x: number; y: number }
  | { kind: 'trash' }
  | { kind: 'next'; scriptId: string; blockId: string }
  | { kind: 'above'; scriptId: string }
  | { kind: 'branch'; scriptId: string; blockId: string; branchIndex: number }
  | { kind: 'input'; scriptId: string; blockId: string; input: string };

export interface DragInfo {
  readonly source: 'palette' | 'existing';
  /** 被拖顶块定义（决定可用落点类型） */
  readonly def: BlockDefinition;
  readonly classDef: BlockClassDefinition;
  /** existing 源：源节点；palette 源在落点时取当前编辑节点 */
  readonly nodeId: string | null;
  readonly originScriptId: string | null;
  readonly originBlockId: string | null;
  /** 粘性拖拽（点击拾取，无按下指针） */
  readonly sticky: boolean;
}

/** 落点高亮（相对 surface 元素的坐标） */
export type DropHighlight =
  | { kind: 'below'; left: number; top: number; width: number }
  | { kind: 'above'; left: number; top: number; width: number }
  | { kind: 'branch'; left: number; top: number; width: number; height: number }
  | { kind: 'socket'; left: number; top: number; width: number; height: number };

export interface DragState {
  info: DragInfo;
  /** null = 指针不在工作区内且不在调色板删除区 */
  target: DropTarget | null;
  overTrash: boolean;
  highlight: DropHighlight | null;
  pointerX: number;
  pointerY: number;
  /** 发起拖拽的指针 id；粘性拖拽为 null */
  pointerId: number | null;
}

// ---------- 模块级单例状态 ----------

let surface: SurfaceContext | null = null;
let drag: DragState | null = null;
let lastDragEndedAt = 0;
let surfaceListeners: Array<() => void> = [];

interface PendingPick {
  pointerId: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
  touch: boolean;
  timer: number;
  palette?: { def: BlockDefinition; classDef: BlockClassDefinition };
  existing?: { nodeId: string; scriptId: string; blockId: string };
}
let pending: PendingPick | null = null;

const panPointers = new Map<number, { x: number; y: number }>();
let pinch: { dist: number; midX: number; midY: number } | null = null;

const stateListeners = new Set<() => void>();
const moveListeners = new Set<(x: number, y: number) => void>();

let moveRaf = 0;
let queuedPointer: { x: number; y: number } | null = null;

// ---------- 工具 ----------

function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return target.closest('input, select, textarea, button, option, [contenteditable]') !== null;
}

function blockElementOf(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  return target.closest<HTMLElement>('.ff-blockselect[data-block-id]');
}

function scriptIdOf(el: Element | null): string | null {
  const scriptEl = el?.closest<HTMLElement>('[data-script-id]');
  return scriptEl?.dataset.scriptId ?? null;
}

function cssEscape(id: string): string {
  return typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(id) : id.replace(/"/g, '\\"');
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function publishState(): void {
  for (const l of [...stateListeners]) l();
}

// ---------- 表面（workspace）注册 ----------

/** WorkspacePanel 挂载时调用；返回清理函数。 */
export function setSurface(ctx: SurfaceContext | null): () => void {
  teardownSurface();
  surface = ctx;
  if (ctx === null) return () => undefined;
  const el = ctx.element;

  const onPointerDown = (e: PointerEvent): void => {
    if (drag !== null && drag.info.sticky) return; // 粘性放置由 window 捕获层处理
    if (isInteractiveTarget(e.target)) return;
    const blockEl = blockElementOf(e.target);
    if (blockEl !== null) {
      const scriptId = scriptIdOf(blockEl);
      const blockId = blockEl.dataset.blockId ?? null;
      const nodeId = ctx.getNodeId();
      if (scriptId !== null && blockId !== null && nodeId !== null) {
        startPending(e, { existing: { nodeId, scriptId, blockId } });
        e.preventDefault();
        return;
      }
    }
    // 空白处：平移
    panPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (panPointers.size === 2 && drag === null && pending === null) {
      pinch = measurePinch();
    }
  };

  const onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      zoomAround(Math.exp(-e.deltaY * 0.0014), e.clientX, e.clientY);
    } else if (e.shiftKey) {
      useUiStore.getState().panWorkspace(0, -e.deltaY);
    } else {
      useUiStore.getState().panWorkspace(-e.deltaX, -e.deltaY);
    }
  };

  // 粘性拖拽：任意位置的下一次按下决定放置 / 取消
  const onWindowPointerDownCapture = (e: PointerEvent): void => {
    if (drag === null || !drag.info.sticky) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = el.getBoundingClientRect();
    const inside =
      e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom;
    if (inside) {
      queueUpdate(e.clientX, e.clientY);
      flushQueuedUpdate();
      finishDrag();
    } else {
      cancelDrag();
    }
  };

  const onWindowPointerMove = (e: PointerEvent): void => {
    if (drag !== null) {
      // 粘性拖拽也跟随未按下的鼠标移动
      queueUpdate(e.clientX, e.clientY);
      return;
    }
    if (pending !== null && pending.pointerId === e.pointerId) {
      updatePending(e.clientX, e.clientY);
      return;
    }
    if (!panPointers.has(e.pointerId)) return;
    const prev = panPointers.get(e.pointerId);
    panPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch !== null) {
      const next = measurePinch();
      if (next !== null) {
        const factor = next.dist / pinch.dist;
        zoomAround(factor, next.midX, next.midY);
        useUiStore.getState().panWorkspace(next.midX - pinch.midX, next.midY - pinch.midY);
        pinch = next;
      }
      return;
    }
    if (prev !== undefined) {
      useUiStore.getState().panWorkspace(e.clientX - prev.x, e.clientY - prev.y);
    }
  };

  const onWindowPointerUp = (e: PointerEvent): void => {
    if (drag !== null && !drag.info.sticky && drag.pointerId === e.pointerId) {
      queueUpdate(e.clientX, e.clientY);
      flushQueuedUpdate();
      finishDrag();
      return;
    }
    clearPending();
    panPointers.delete(e.pointerId);
    if (panPointers.size < 2) pinch = null;
  };

  const onWindowPointerCancel = (e: PointerEvent): void => {
    if (pending !== null && pending.pointerId === e.pointerId) clearPending();
    panPointers.delete(e.pointerId);
    if (panPointers.size < 2) pinch = null;
    if (drag !== null && !drag.info.sticky) cancelDrag();
  };

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape') return;
    if (drag !== null) cancelDrag();
    else if (pending !== null) clearPending();
  };

  el.addEventListener('pointerdown', onPointerDown);
  el.addEventListener('wheel', onWheel, { passive: false });
  window.addEventListener('pointerdown', onWindowPointerDownCapture, true);
  window.addEventListener('pointermove', onWindowPointerMove);
  window.addEventListener('pointerup', onWindowPointerUp);
  window.addEventListener('pointercancel', onWindowPointerCancel);
  window.addEventListener('keydown', onKeyDown);
  surfaceListeners = [
    () => el.removeEventListener('pointerdown', onPointerDown),
    () => el.removeEventListener('wheel', onWheel),
    () => window.removeEventListener('pointerdown', onWindowPointerDownCapture, true),
    () => window.removeEventListener('pointermove', onWindowPointerMove),
    () => window.removeEventListener('pointerup', onWindowPointerUp),
    () => window.removeEventListener('pointercancel', onWindowPointerCancel),
    () => window.removeEventListener('keydown', onKeyDown),
  ];
  return teardownSurface;
}

function teardownSurface(): void {
  for (const off of surfaceListeners) off();
  surfaceListeners = [];
  cancelDrag();
  clearPending();
  panPointers.clear();
  pinch = null;
  surface = null;
}

function measurePinch(): { dist: number; midX: number; midY: number } | null {
  const pts = [...panPointers.values()];
  if (pts.length < 2) return null;
  const [a, b] = pts;
  return {
    dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
    midX: (a.x + b.x) / 2,
    midY: (a.y + b.y) / 2,
  };
}

function zoomAround(factor: number, clientX: number, clientY: number): void {
  const el = surface?.element;
  if (el === null || el === undefined) return;
  const rect = el.getBoundingClientRect();
  const { workspace } = useUiStore.getState();
  const next = clamp(workspace.zoom * factor, ZOOM_MIN, ZOOM_MAX);
  const applied = next / workspace.zoom;
  if (applied === 1) return;
  useUiStore.getState().zoomWorkspace(applied, clientX - rect.left, clientY - rect.top);
}

// ---------- 视图命令（快捷键 / 调试跳转用） ----------

export function zoomBy(factor: number): void {
  const el = surface?.element;
  if (el === null || el === undefined) {
    useUiStore.getState().zoomWorkspace(factor);
    return;
  }
  const rect = el.getBoundingClientRect();
  zoomAround(factor, rect.left + rect.width / 2, rect.top + rect.height / 2);
}

export function resetView(): void {
  useUiStore.setState({ workspace: { x: 0, y: 0, zoom: 1 } });
}

/** 把指定脚本居中到工作区；返回是否找到 */
export function centerScript(scriptId: string): boolean {
  const doc = useProjectStore.getState().doc;
  const el = surface?.element;
  if (doc === null || el === null || el === undefined) return false;
  for (const node of Object.values(doc.nodes)) {
    const script = node.scripts.find((s) => s.id === scriptId);
    if (script === undefined) continue;
    const rect = el.getBoundingClientRect();
    const { zoom } = useUiStore.getState().workspace;
    useUiStore.setState({
      workspace: {
        x: rect.width / 2 - script.x * zoom,
        y: rect.height / 2 - script.y * zoom - 60,
        zoom,
      },
    });
    return true;
  }
  return false;
}

// ---------- 拖拽会话 ----------

export function subscribeDrag(listener: () => void): () => void {
  stateListeners.add(listener);
  return () => {
    stateListeners.delete(listener);
  };
}

/** 拖影跟随（rAF 节流；订阅方直接写 DOM，不触发 React 渲染） */
export function subscribeDragMove(listener: (x: number, y: number) => void): () => void {
  moveListeners.add(listener);
  return () => {
    moveListeners.delete(listener);
  };
}

export function getDragState(): DragState | null {
  return drag;
}

export function isDragActive(): boolean {
  return drag !== null;
}

export function cancelDrag(): void {
  if (drag === null) return;
  drag = null;
  lastDragEndedAt = Date.now();
  setPaletteTrashHint(false);
  publishState();
}

function setPaletteTrashHint(on: boolean): void {
  const root = surface?.paletteRoot();
  if (root === null || root === undefined) return;
  root.classList.toggle('ff-ws-trash', on);
}

/** 调色板条目 pointerdown：进入拾取等待（阈值 / 长按后真正开始拖拽） */
export function beginPalettePending(e: PointerEvent, def: BlockDefinition, classDef: BlockClassDefinition): void {
  if (drag !== null) return;
  startPending(e, { palette: { def, classDef } });
}

/** 点击拾取（PaletteView onPick）：粘性拖拽；Esc / 点到工作区外取消 */
export function startPaletteDrag(
  def: BlockDefinition,
  classDef: BlockClassDefinition,
  screenX: number,
  screenY: number,
): void {
  if (drag !== null || Date.now() - lastDragEndedAt < 300) return;
  const nodeId = surface?.getNodeId() ?? useProjectStore.getState().selectedNodeId;
  drag = {
    info: { source: 'palette', def, classDef, nodeId, originScriptId: null, originBlockId: null, sticky: true },
    target: null,
    overTrash: false,
    highlight: null,
    pointerX: screenX,
    pointerY: screenY,
    pointerId: null,
  };
  publishState();
  queueUpdate(screenX, screenY);
}

function startPending(
  e: PointerEvent,
  pick: { palette?: { def: BlockDefinition; classDef: BlockClassDefinition }; existing?: { nodeId: string; scriptId: string; blockId: string } },
): void {
  clearPending();
  const touch = e.pointerType === 'touch';
  const timer = touch
    ? window.setTimeout(() => {
        const p = pending;
        if (p === null) return;
        pending = null;
        if (p.palette !== undefined) {
          beginDragFromPalette(p.palette.def, p.palette.classDef, p.x, p.y, p.pointerId);
        } else if (p.existing !== undefined) {
          beginDragFromExisting(p.existing, p.x, p.y, p.pointerId);
        }
      }, LONG_PRESS_MS)
    : 0;
  pending = {
    pointerId: e.pointerId,
    startX: e.clientX,
    startY: e.clientY,
    x: e.clientX,
    y: e.clientY,
    touch,
    timer,
    palette: pick.palette,
    existing: pick.existing,
  };
}

function updatePending(x: number, y: number): void {
  const p = pending;
  if (p === null) return;
  p.x = x;
  p.y = y;
  const dist = Math.hypot(x - p.startX, y - p.startY);
  if (p.touch) {
    if (dist > TOUCH_CANCEL_PX) {
      // 长按未到先移动：取消拾取，转为平移（触屏滚动语义）
      clearPending();
      panPointers.set(p.pointerId, { x, y });
    }
    return; // 触屏等长按计时器触发
  }
  if (dist > MOVE_THRESHOLD) {
    pending = null;
    if (p.palette !== undefined) {
      beginDragFromPalette(p.palette.def, p.palette.classDef, x, y, p.pointerId);
    } else if (p.existing !== undefined) {
      beginDragFromExisting(p.existing, x, y, p.pointerId);
    }
  }
}

function clearPending(): void {
  const p = pending;
  if (p === null) return;
  if (p.timer !== 0) window.clearTimeout(p.timer);
  pending = null;
}

function beginDragFromPalette(
  def: BlockDefinition,
  classDef: BlockClassDefinition,
  x: number,
  y: number,
  pointerId: number,
): void {
  const nodeId = surface?.getNodeId() ?? useProjectStore.getState().selectedNodeId;
  drag = {
    info: { source: 'palette', def, classDef, nodeId, originScriptId: null, originBlockId: null, sticky: false },
    target: null,
    overTrash: false,
    highlight: null,
    pointerX: x,
    pointerY: y,
    pointerId,
  };
  publishState();
  queueUpdate(x, y);
}

function beginDragFromExisting(
  origin: { nodeId: string; scriptId: string; blockId: string },
  x: number,
  y: number,
  pointerId: number,
): void {
  const doc = useProjectStore.getState().doc;
  const node = doc?.nodes[origin.nodeId];
  const script = node?.scripts.find((s) => s.id === origin.scriptId);
  const block = script?.blocks[origin.blockId];
  if (block === undefined) return;
  const resolved = resolveBlockDef(block.opcode);
  if (resolved === null) return;
  drag = {
    info: {
      source: 'existing',
      def: resolved.def,
      classDef: resolved.classDef,
      nodeId: origin.nodeId,
      originScriptId: origin.scriptId,
      originBlockId: origin.blockId,
      sticky: false,
    },
    target: null,
    overTrash: false,
    highlight: null,
    pointerX: x,
    pointerY: y,
    pointerId,
  };
  publishState();
  queueUpdate(x, y);
}

// ---------- rAF 节流的拖拽更新 ----------

function queueUpdate(x: number, y: number): void {
  queuedPointer = { x, y };
  if (moveRaf !== 0) return;
  moveRaf = requestAnimationFrame(() => {
    moveRaf = 0;
    flushQueuedUpdate();
  });
}

function flushQueuedUpdate(): void {
  const p = queuedPointer;
  if (p === null) return;
  if (moveRaf !== 0) {
    cancelAnimationFrame(moveRaf);
    moveRaf = 0;
  }
  queuedPointer = null;
  if (drag === null) return;
  updateDragAt(p.x, p.y);
  for (const l of [...moveListeners]) l(drag.pointerX, drag.pointerY);
}

function overPaletteRoot(x: number, y: number): boolean {
  const root = surface?.paletteRoot();
  if (root === null || root === undefined) return false;
  const r = root.getBoundingClientRect();
  return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
}

function updateDragAt(cx: number, cy: number): void {
  const state = drag;
  const el = surface?.element;
  if (state === null || el === null || el === undefined) return;
  state.pointerX = cx;
  state.pointerY = cy;

  const prevTrash = state.overTrash;
  const prevTarget = state.target;
  const prevHighlight = state.highlight;

  const overTrash = state.info.source === 'existing' && overPaletteRoot(cx, cy);
  state.overTrash = overTrash;
  setPaletteTrashHint(overTrash);

  let target: DropTarget | null = null;
  let highlight: DropHighlight | null = null;
  if (!overTrash) {
    const rect = el.getBoundingClientRect();
    const inside = cx >= rect.left && cx <= rect.right && cy >= rect.top && cy <= rect.bottom;
    if (inside) {
      const candidate = nearestCandidate(cx, cy);
      if (candidate !== null) {
        target = candidate.target;
        highlight = candidate.highlight;
      } else {
        target = { kind: 'workspace', x: screenToWorkspaceX(cx), y: screenToWorkspaceY(cy) };
      }
    }
  }
  state.target = target;
  state.highlight = highlight;

  if (!sameTarget(prevTarget, target) || prevTrash !== overTrash || !sameHighlight(prevHighlight, highlight)) {
    publishState();
  }
}

function screenToWorkspaceX(cx: number): number {
  const el = surface?.element;
  if (el === null || el === undefined) return 0;
  const rect = el.getBoundingClientRect();
  const { workspace } = useUiStore.getState();
  return (cx - rect.left - workspace.x) / Math.max(0.01, workspace.zoom);
}

function screenToWorkspaceY(cy: number): number {
  const el = surface?.element;
  if (el === null || el === undefined) return 0;
  const rect = el.getBoundingClientRect();
  const { workspace } = useUiStore.getState();
  return (cy - rect.top - workspace.y) / Math.max(0.01, workspace.zoom);
}

function sameTarget(a: DropTarget | null, b: DropTarget | null): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  if (a.kind !== b.kind) return false;
  if (a.kind === 'workspace') return true; // 坐标变化不触发语义刷新
  if (a.kind === 'trash') return true;
  if (a.kind === 'next') return b.kind === 'next' && b.blockId === a.blockId;
  if (a.kind === 'above') return b.kind === 'above' && b.scriptId === a.scriptId;
  if (a.kind === 'branch') return b.kind === 'branch' && b.blockId === a.blockId && b.branchIndex === a.branchIndex;
  return b.kind === 'input' && b.blockId === a.blockId && b.input === a.input;
}

function sameHighlight(a: DropHighlight | null, b: DropHighlight | null): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  return a.kind === b.kind && a.left === b.left && a.top === b.top;
}

// ---------- 落点候选（DOM 测量） ----------

interface Candidate {
  readonly target: DropTarget;
  readonly highlight: DropHighlight;
  readonly x: number;
  readonly y: number;
}

function buildCandidates(
  doc: ProjectDoc,
  nodeId: string,
  sourceShape: BlockDefinition['shape'],
  excludedBlocks: ReadonlySet<string>,
  excludedScripts: ReadonlySet<string>,
): Candidate[] {
  const el = surface?.element;
  if (el === null || el === undefined) return [];
  const node = doc.nodes[nodeId];
  if (node === undefined) return [];
  const sourceStackable = sourceShape === 'stack' || sourceShape === 'c' || sourceShape === 'cap';
  const sourceInline = sourceShape === 'reporter' || sourceShape === 'boolean';
  const surfaceRect = el.getBoundingClientRect();
  const out: Candidate[] = [];

  for (const script of node.scripts) {
    const stackEl = el.querySelector<HTMLElement>(`[data-script-id="${cssEscape(script.id)}"]`);
    if (stackEl === null) continue;
    const topBlock = script.top !== null ? script.blocks[script.top] : undefined;
    if (topBlock === undefined) continue;

    // 顶块上方插入（source 链尾接回原脚本顶块；目标顶块不能是 hat）
    if (sourceStackable && !excludedScripts.has(script.id)) {
      const topEl = stackEl.querySelector<HTMLElement>(`[data-block-id="${cssEscape(topBlock.id)}"]`);
      const topResolved = resolveBlockDef(topBlock.opcode);
      if (
        topEl !== null &&
        topResolved !== null &&
        topResolved.def.shape !== 'hat' &&
        !excludedBlocks.has(topBlock.id)
      ) {
        const r = topEl.getBoundingClientRect();
        out.push({
          target: { kind: 'above', scriptId: script.id },
          highlight: { kind: 'above', left: r.left - surfaceRect.left, top: r.top - surfaceRect.top - 3, width: r.width },
          x: r.left + 24,
          y: r.top + 2,
        });
      }
    }

    const blockEls = stackEl.querySelectorAll<HTMLElement>('[data-block-id]');
    for (const blockEl of blockEls) {
      const blockId = blockEl.dataset.blockId ?? '';
      const block = script.blocks[blockId];
      if (block === undefined || excludedBlocks.has(blockId)) continue;
      const resolved = resolveBlockDef(block.opcode);
      if (resolved === null) continue;
      const inline = blockEl.closest('[data-ff-socket]') !== null;
      const r = blockEl.getBoundingClientRect();

      // 下方拼接（hat / stack / c 有底榫；cap / reporter / boolean 无）
      if (
        sourceStackable &&
        !inline &&
        (resolved.def.shape === 'stack' || resolved.def.shape === 'c' || resolved.def.shape === 'hat')
      ) {
        out.push({
          target: { kind: 'next', scriptId: script.id, blockId },
          highlight: {
            kind: 'below',
            left: r.left - surfaceRect.left,
            top: r.top - surfaceRect.top + r.height - 3,
            width: r.width,
          },
          x: r.left + 24,
          y: r.bottom - 3,
        });
      }

      // C 块分支槽（插到分支顶部；connectBranch 自动把原顶块接到源链尾后）
      if (sourceStackable && resolved.def.shape === 'c') {
        const branchEls = [...blockEl.querySelectorAll<HTMLElement>('.ff-block__branch')].filter(
          (b) => b.closest('[data-block-id]') === blockEl,
        );
        branchEls.forEach((branchEl, index) => {
          const br = branchEl.getBoundingClientRect();
          out.push({
            target: { kind: 'branch', scriptId: script.id, blockId, branchIndex: index },
            highlight: {
              kind: 'branch',
              left: br.left - surfaceRect.left,
              top: br.top - surfaceRect.top,
              width: br.width,
              height: br.height,
            },
            x: br.left + 14,
            y: br.top + 12,
          });
        });
      }

      // 输入槽（reporter / boolean 才可）
      if (sourceInline && resolved.def.inputs !== undefined) {
        const slots = directSlotElements(blockEl);
        specInputOrder(resolved.def).forEach((name, k) => {
          const spec = resolved.def.inputs?.[name];
          const slotEl = slots[k];
          if (spec === undefined || slotEl === undefined) return;
          const accepts =
            spec.type === 'boolean'
              ? sourceShape === 'boolean'
              : sourceShape === 'reporter' &&
                (spec.type === 'number' || spec.type === 'string' || spec.type === 'any' || spec.type === 'angle');
          if (!accepts) return;
          const sr = slotEl.getBoundingClientRect();
          out.push({
            target: { kind: 'input', scriptId: script.id, blockId, input: name },
            highlight: {
              kind: 'socket',
              left: sr.left - surfaceRect.left,
              top: sr.top - surfaceRect.top,
              width: sr.width,
              height: sr.height,
            },
            x: sr.left + sr.width / 2,
            y: sr.top + sr.height / 2,
          });
        });
      }
    }
  }
  return out;
}

/** spec 文本中的输入槽渲染顺序（与 BlockView 的 %NAME 顺序一致） */
function specInputOrder(def: BlockDefinition): string[] {
  const out: string[] = [];
  const re = /%([A-Za-z0-9_]+)/g;
  let m: RegExpExecArray | null = re.exec(def.spec);
  while (m !== null) {
    const name = m[1];
    if (!/^BRANCH\d*$/i.test(name) && def.inputs !== undefined && name in def.inputs && !out.includes(name)) {
      out.push(name);
    }
    m = re.exec(def.spec);
  }
  return out;
}

/** 块元素直属的输入槽（排除内嵌子积木自己的槽） */
function directSlotElements(blockEl: HTMLElement): HTMLElement[] {
  const all = blockEl.querySelectorAll<HTMLElement>('.ff-block__slot');
  const out: HTMLElement[] = [];
  for (const el of all) {
    const nested = el.parentElement?.closest('.ff-block__slot') ?? null;
    if (nested !== null && blockEl.contains(nested)) continue;
    out.push(el);
  }
  return out;
}

function nearestCandidate(cx: number, cy: number): Candidate | null {
  const state = drag;
  const el = surface?.element;
  const doc = useProjectStore.getState().doc;
  if (state === null || el === null || el === undefined || doc === null) return null;
  const nodeId = state.info.source === 'existing' ? state.info.nodeId : surface?.getNodeId();
  if (nodeId === null || nodeId === undefined) return null;
  let excludedBlocks = new Set<string>();
  let excludedScripts = new Set<string>();
  if (state.info.source === 'existing' && state.info.originBlockId !== null) {
    const node = doc.nodes[nodeId];
    const origin = node?.scripts.find((s) => s.id === state.info.originScriptId);
    if (origin !== undefined && state.info.originBlockId in origin.blocks) {
      excludedBlocks = new Set(collectSubtree(origin, state.info.originBlockId));
      if (origin.top === state.info.originBlockId) excludedScripts.add(origin.id);
    }
  }
  const candidates = buildCandidates(doc, nodeId, state.info.def.shape, excludedBlocks, excludedScripts);
  let best: Candidate | null = null;
  let bestDist = SNAP_RADIUS;
  for (const c of candidates) {
    const dist = Math.hypot(c.x - cx, c.y - cy);
    if (dist <= bestDist) {
      bestDist = dist;
      best = c;
    }
  }
  return best;
}

// ---------- 落点提交（单次 apply，无事务方案） ----------

function finishDrag(): void {
  const state = drag;
  if (state === null) return;
  flushQueuedUpdate();
  const info = state.info;
  const doc = useProjectStore.getState().doc;
  const nodeId = info.source === 'existing' ? info.nodeId : surface?.getNodeId();
  if (doc === null || nodeId === null || nodeId === undefined) {
    if (info.source === 'palette') {
      useUiStore.getState().pushToast('请先在场景树中选择一个节点再拖入积木', 'warn');
    }
    cancelDrag();
    return;
  }
  try {
    const drop = { x: screenToWorkspaceX(state.pointerX), y: screenToWorkspaceY(state.pointerY) };
    if (info.source === 'existing' && state.overTrash) {
      commitRemoveBlock(nodeId, info);
    } else if (state.target !== null) {
      if (info.source === 'palette') {
        commitPaletteDrop(nodeId, info, state.target, drop);
      } else {
        commitExistingDrop(nodeId, info, state.target, drop);
      }
    }
    // target === null：拖到工作区外（非调色板）→ 不提交（什么都不发生）
  } catch (err) {
    useUiStore.getState().pushToast(`放置积木失败：${err instanceof Error ? err.message : String(err)}`, 'error');
  }
  cancelDrag();
}

function commitRemoveBlock(nodeId: string, info: DragInfo): void {
  if (info.originScriptId === null || info.originBlockId === null) return;
  const scriptId = info.originScriptId;
  const blockId = info.originBlockId;
  projectActions.apply('删除积木', (d) => {
    removeBlock(d, nodeId, scriptId, blockId);
  });
}

function commitPaletteDrop(
  nodeId: string,
  info: DragInfo,
  target: DropTarget,
  drop: { x: number; y: number },
): void {
  if (target.kind === 'trash') return;
  projectActions.apply('拖入积木', (d) => {
    const block = createBlockFromDef(info.def, d);
    if (target.kind === 'workspace') {
      addBlock(d, nodeId, block, null, target.x, target.y);
    } else if (target.kind === 'above') {
      const scriptId = addBlock(d, nodeId, block, null, drop.x, drop.y);
      const script = findScript(d, nodeId, scriptId);
      if (script !== undefined && script.top !== null) {
        connectNext(d, nodeId, scriptId, chainTail(script, script.top), target.scriptId);
      }
    } else {
      addBlock(d, nodeId, block, target, 0, 0);
    }
  });
}

function commitExistingDrop(
  nodeId: string,
  info: DragInfo,
  target: DropTarget,
  drop: { x: number; y: number },
): void {
  const originScriptId = info.originScriptId;
  const originBlockId = info.originBlockId;
  if (originScriptId === null || originBlockId === null) return;
  projectActions.apply('拖动积木', (d) => {
    switch (target.kind) {
      case 'trash':
        removeBlock(d, nodeId, originScriptId, originBlockId);
        break;
      case 'workspace':
        // 顶块 = 移动脚本；其余 = 拖出为浮脚本（detachBlockChain 两种情况都处理坐标）
        detachBlockChain(d, nodeId, originScriptId, originBlockId, target.x, target.y);
        break;
      case 'next': {
        const sid = detachBlockChain(d, nodeId, originScriptId, originBlockId, drop.x, drop.y);
        connectNext(d, nodeId, target.scriptId, target.blockId, sid);
        break;
      }
      case 'branch': {
        const sid = detachBlockChain(d, nodeId, originScriptId, originBlockId, drop.x, drop.y);
        connectBranch(d, nodeId, target.scriptId, target.blockId, target.branchIndex, sid);
        break;
      }
      case 'input': {
        const sid = detachBlockChain(d, nodeId, originScriptId, originBlockId, drop.x, drop.y);
        setInput(d, nodeId, target.scriptId, target.blockId, target.input, sid);
        break;
      }
      case 'above': {
        const sid = detachBlockChain(d, nodeId, originScriptId, originBlockId, drop.x, drop.y);
        const script = findScript(d, nodeId, sid);
        if (script !== undefined && script.top !== null) {
          connectNext(d, nodeId, sid, chainTail(script, script.top), target.scriptId);
        }
        break;
      }
      default:
        break;
    }
  });
}
