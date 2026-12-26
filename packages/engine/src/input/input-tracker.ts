/**
 * 输入桥：把 DOM 事件归一化后交给回调，不做任何业务判断（纯事件桥）。
 *
 * 键盘：
 * - 挂 window（舞台元素无需获得焦点即可响应积木的按键感知）；
 *   输入框/文本域/下拉/可编辑元素聚焦时忽略，避免与编辑器输入冲突。
 * - 方向键与空格阻止默认行为（防页面滚动）。
 * - key 归一化：'ArrowUp'→'↑'、'ArrowDown'→'↓'、'ArrowLeft'→'←'、'ArrowRight'→'→'、
 *   ' '→'空格'；字母小写；数字与其他键原样。
 *
 * 指针（Pointer Events 统一鼠标/触摸/触控笔）：
 * - pointerdown/pointermove 挂目标元素；pointerup/pointercancel 挂 window 以捕获舞台外释放。
 * - 坐标换算：getBoundingClientRect → 以元素中心为原点、y 向上翻转的世界坐标；
 *   默认 1 CSS 像素 = 1 世界单位，attach 时可传 stageSize（舞台逻辑尺寸）使元素显示尺寸
 *   与舞台逻辑尺寸不一致（CSS 缩放）时坐标依然正确。
 *
 * 命中检测（hitTest）：
 * - 提供 view2d 时 x/y 视为画布逻辑坐标（左上原点），先经 screenToWorld 换算（用 attach
 *   时记录的舞台尺寸）；否则 x/y 直接视为世界坐标。
 * - 世界坐标 → 节点本地逆变换（逆旋转、除缩放），按 zIndex 顶层优先返回第一个命中的
 *   可见节点。
 */
import { Camera2D, type CameraView2D } from '../camera/camera-2d';
import type { RenderNode } from '../render/renderer';

const DEG2RAD = Math.PI / 180;

export interface PointerSample {
  /** 世界坐标（舞台中心为原点，+y 向上） */
  x: number;
  y: number;
  /** 是否有指针处于按下状态 */
  down: boolean;
  /** 主键 0 / 中键 1 / 次键 2；未按下时为 0 */
  button: number;
  /** 'mouse' | 'pen' | 'touch' */
  pointerType: string;
}

export type KeyCallback = (key: string, down: boolean) => void;
export type PointerCallback = (sample: PointerSample) => void;

export interface StageSize {
  width: number;
  height: number;
}

const KEY_ALIASES: Readonly<Record<string, string>> = {
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  ' ': '空格',
};

/** 键名归一化（供 InputTracker 与外部复用，如 VM 的按键状态表）。 */
export function normalizeKey(key: string): string {
  if (key in KEY_ALIASES) return KEY_ALIASES[key];
  if (/^[a-z]$/.test(key)) return key;
  if (/^[A-Z]$/.test(key)) return key.toLowerCase();
  return key; // 数字与其他键原样
}

function isEditable(el: EventTarget | null): boolean {
  if (typeof HTMLElement === 'undefined' || !(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

export class InputTracker {
  /** 键盘回调（可直接赋值替换） */
  onKey: KeyCallback = () => {};
  /** 指针回调（可直接赋值替换） */
  onPointer: PointerCallback = () => {};

  private target: HTMLElement | null = null;
  private stageW = 480;
  private stageH = 360;
  private pressed = new Set<number>();
  private lastButton = 0;
  private detachFns: Array<() => void> = [];

  constructor(opts?: { onKey?: KeyCallback; onPointer?: PointerCallback }) {
    if (opts?.onKey !== undefined) this.onKey = opts.onKey;
    if (opts?.onPointer !== undefined) this.onPointer = opts.onPointer;
  }

  /**
   * 挂接事件。stageSize 为舞台逻辑尺寸（世界坐标范围）；
   * 缺省时按元素显示尺寸（clientWidth/Height）当作世界尺寸，即 1 CSS 像素 = 1 世界单位。
   */
  attach(target: HTMLElement, stageSize?: StageSize): void {
    this.detach();
    this.target = target;
    this.stageW = stageSize?.width ?? (target.clientWidth > 0 ? target.clientWidth : 480);
    this.stageH = stageSize?.height ?? (target.clientHeight > 0 ? target.clientHeight : 360);

    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    target.addEventListener('pointerdown', this.handlePointerDown);
    target.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('pointercancel', this.handlePointerUp);
    this.detachFns = [
      () => window.removeEventListener('keydown', this.handleKeyDown),
      () => window.removeEventListener('keyup', this.handleKeyUp),
      () => target.removeEventListener('pointerdown', this.handlePointerDown),
      () => target.removeEventListener('pointermove', this.handlePointerMove),
      () => window.removeEventListener('pointerup', this.handlePointerUp),
      () => window.removeEventListener('pointercancel', this.handlePointerUp),
    ];
  }

  /** 移除全部监听（幂等）。 */
  detach(): void {
    for (const fn of this.detachFns) fn();
    this.detachFns = [];
    this.target = null;
    this.pressed.clear();
  }

  /** detach 的别名（与其他引擎组件的生命周期 API 对齐）。 */
  dispose(): void {
    this.detach();
  }

  /**
   * 命中检测：返回覆盖 (x, y) 的最顶层可见节点。
   * @param view2d 提供时 x/y 为画布逻辑坐标（左上原点），先换算为世界坐标；否则已是世界坐标。
   */
  hitTest(nodes: readonly RenderNode[], x: number, y: number, view2d?: CameraView2D): RenderNode | null {
    let wx = x;
    let wy = y;
    if (view2d !== undefined) {
      const world = Camera2D.screenToWorld(view2d, this.stageW, this.stageH, { x, y });
      wx = world.x;
      wy = world.y;
    }
    // zIndex 顶层优先（稳定排序：同层时数组靠后者视为更上层）
    const sorted = [...nodes].sort((a, b) => b.zIndex - a.zIndex);
    for (const n of sorted) {
      if (!n.visible) continue;
      const effSx = (n.scaleX * n.size) / 100;
      const effSy = (n.scaleY * n.size) / 100;
      if (effSx === 0 || effSy === 0) continue;
      const rad = n.rotation * DEG2RAD;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const dx = wx - n.worldX;
      const dy = wy - n.worldY;
      // 世界 → 本地：逆旋转（R(-ρ)）后除以缩放
      const rx = dx * cos + dy * sin;
      const ry = -dx * sin + dy * cos;
      const lx = rx / effSx;
      const ly = ry / effSy;
      const hw = n.width / 2;
      const hh = n.height / 2;
      if (lx >= -hw && lx <= hw && ly >= -hh && ly <= hh) return n;
    }
    return null;
  }

  // ---------- 内部事件处理 ----------

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (isEditable(e.target)) return;
    if (e.key in KEY_ALIASES) e.preventDefault(); // 方向键/空格不滚动页面
    this.onKey(normalizeKey(e.key), true);
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    if (isEditable(e.target)) return;
    this.onKey(normalizeKey(e.key), false);
  };

  private handlePointerDown = (e: PointerEvent): void => {
    if (this.target === null) return;
    this.pressed.add(e.pointerId);
    this.lastButton = e.button;
    const p = this.toWorld(e);
    this.onPointer({ x: p.x, y: p.y, down: true, button: e.button, pointerType: e.pointerType });
  };

  private handlePointerMove = (e: PointerEvent): void => {
    if (this.target === null) return;
    const down = this.pressed.size > 0;
    const p = this.toWorld(e);
    this.onPointer({ x: p.x, y: p.y, down, button: down ? this.lastButton : 0, pointerType: e.pointerType });
  };

  private handlePointerUp = (e: PointerEvent): void => {
    if (this.target === null) return;
    this.pressed.delete(e.pointerId);
    const p = this.toWorld(e);
    this.onPointer({ x: p.x, y: p.y, down: this.pressed.size > 0, button: e.button, pointerType: e.pointerType });
  };

  /** 元素坐标 → 世界坐标：以元素中心为原点，y 向上翻转；按舞台尺寸/显示尺寸比例换算。 */
  private toWorld(e: PointerEvent): { x: number; y: number } {
    const target = this.target;
    if (target === null) return { x: 0, y: 0 };
    const rect = target.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const sx = this.stageW / Math.max(1, rect.width);
    const sy = this.stageH / Math.max(1, rect.height);
    return { x: (e.clientX - cx) * sx, y: (cy - e.clientY) * sy };
  }
}
