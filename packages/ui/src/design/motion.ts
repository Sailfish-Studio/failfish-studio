/**
 * 动效原语：全部可中断、可降级。
 * - 降级：`document.documentElement.dataset.motion` 为 'off' / 'reduced' 时直接终态；
 *   未设置时以 `prefers-reduced-motion: reduce` 兜底（见 getMotionLevel）。
 * - 中断：spring 以 onUpdate 函数引用为键 —— 用同一 onUpdate 再次调用即中断上一次，
 *   并从当前值 + 当前速度续接；所有钩子返回的清理函数可随时取消。
 * 供 React 使用的部分（hooks）与纯函数分离；本文件不含 JSX。
 */
import type { CSSProperties, RefCallback } from 'react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

export type MotionLevel = 'full' | 'reduced' | 'off';

/**
 * SSR 安全的 layout effect（服务端渲染退化为 useEffect，避免 React 警告）。
 * 首帧可见类钩子（useViewportFade）需要在绘制前同步完成首次判定。
 */
export const useClientLayoutEffect: typeof useLayoutEffect =
  typeof window === 'undefined' ? useEffect : useLayoutEffect;

/** 读取动效级别：dataset.motion 显式值优先，否则以系统 prefers-reduced-motion 兜底。 */
export function getMotionLevel(): MotionLevel {
  if (typeof document !== 'undefined') {
    const raw = document.documentElement.dataset.motion;
    if (raw === 'off' || raw === 'reduced' || raw === 'full') return raw;
  }
  if (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    return 'reduced';
  }
  return 'full';
}

/** true = 当前处于降级（off / reduced）动效环境。 */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(() => getMotionLevel() !== 'full');
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = (): void => setReduced(getMotionLevel() !== 'full');
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);
  return reduced;
}

// ---------- 弹簧 ----------

export interface SpringOptions {
  from: number;
  to: number;
  /** 默认 170 */
  stiffness?: number;
  /** 默认 20 */
  damping?: number;
  /** 默认 1 */
  mass?: number;
  /** 初始速度（单位/秒），默认 0；重入时被上一段动画的当前速度覆盖 */
  initialVelocity?: number;
  onUpdate(value: number): void;
  onDone?(): void;
}

interface SpringRun {
  value: number;
  velocity: number;
  raf: number;
}

/** 以 onUpdate 引用为键的进行中弹簧（支持重入续接） */
const activeSprings = new WeakMap<(value: number) => void, SpringRun>();

/**
 * rAF 阻尼弹簧。返回 cancel；重入（同一 onUpdate）即中断上一次并从当前值 + 当前速度续接。
 * 动效降级（off / reduced）时直接跳到 to 并立即 onDone。
 */
export function spring(opts: SpringOptions): () => void {
  const {
    from,
    to,
    stiffness = 170,
    damping = 20,
    mass = 1,
    initialVelocity = 0,
    onUpdate,
    onDone,
  } = opts;
  if (getMotionLevel() !== 'full' || !Number.isFinite(from) || !Number.isFinite(to)) {
    onUpdate(to);
    onDone?.();
    return () => undefined;
  }
  const prev = activeSprings.get(onUpdate);
  if (prev) cancelAnimationFrame(prev.raf);
  const run: SpringRun = {
    value: prev ? prev.value : from,
    velocity: prev ? prev.velocity : initialVelocity,
    raf: 0,
  };
  activeSprings.set(onUpdate, run);
  let last = performance.now();
  const step = (now: number): void => {
    let dt = (now - last) / 1000;
    last = now;
    if (dt <= 0) {
      run.raf = requestAnimationFrame(step);
      return;
    }
    if (dt > 0.064) dt = 0.064; // 后台标签页回来的大步长钳制
    const force = -stiffness * (run.value - to);
    const drag = -damping * run.velocity;
    const accel = (force + drag) / mass;
    run.velocity += accel * dt;
    run.value += run.velocity * dt;
    if (Math.abs(to - run.value) < 0.0005 && Math.abs(run.velocity) < 0.005) {
      run.value = to;
      if (activeSprings.get(onUpdate) === run) activeSprings.delete(onUpdate);
      onUpdate(to);
      onDone?.();
      return;
    }
    onUpdate(run.value);
    run.raf = requestAnimationFrame(step);
  };
  run.raf = requestAnimationFrame(step);
  return () => {
    cancelAnimationFrame(run.raf);
    if (activeSprings.get(onUpdate) === run) activeSprings.delete(onUpdate);
  };
}

// ---------- 交错入场 ----------

export interface StaggerEnterHandle {
  ref: RefCallback<HTMLElement>;
  /** 初始样式：降级时为空对象（即直接终态） */
  style: CSSProperties;
}

/**
 * 索引交错入场：opacity 0→1 + translateY(8px→0) 弹簧，索引间隔 30ms。
 * 挂载触发；deps 变化会重新触发。reduced / off 时直接终态（style 为空）。
 * 动画直接写 DOM style，不引起 React 重渲染。
 */
export function useStaggerEnter(index: number, deps: readonly unknown[] = []): StaggerEnterHandle {
  const elRef = useRef<HTMLElement | null>(null);
  const setRef = useCallback((el: HTMLElement | null): void => {
    elRef.current = el;
  }, []);
  const full = getMotionLevel() === 'full';
  useEffect(() => {
    if (!full) return;
    const el = elRef.current;
    if (!el) return;
    el.style.opacity = '0';
    el.style.transform = 'translateY(8px)';
    let cancel: (() => void) | undefined;
    const timer = window.setTimeout(
      () => {
        cancel = spring({
          from: 0,
          to: 1,
          onUpdate: (v) => {
            const node = elRef.current;
            if (!node) return;
            node.style.opacity = String(v);
            node.style.transform = `translateY(${(1 - v) * 8}px)`;
          },
          onDone: () => {
            const node = elRef.current;
            if (node) node.style.transform = '';
          },
        });
      },
      Math.max(0, index) * 30,
    );
    return () => {
      window.clearTimeout(timer);
      cancel?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, full, ...deps]);
  const style: CSSProperties = full ? { opacity: 0, transform: 'translateY(8px)' } : {};
  return { ref: setRef, style };
}

// ---------- 视口淡入 ----------

export interface ViewportFadeHandle<T extends Element> {
  ref: RefCallback<T>;
  visible: boolean;
}

/** useViewportFade 的提前揭示量（与 IO rootMargin 一致）。 */
export const VIEWPORT_FADE_MARGIN = 200;

/** 几何矩形（getBoundingClientRect 的结构面；导出供纯函数测试）。 */
export interface RectLike {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

/**
 * 纯几何：el 与 root 在 margin 阈值内相交（IO rootMargin 的同步近似）。
 * 相交 = 两个矩形在四个方向上都存在（含 margin 扩张后的）重叠。
 */
export function rectsIntersectWithinMargin(el: RectLike, root: RectLike, margin: number): boolean {
  return (
    el.bottom > root.top - margin &&
    el.top < root.bottom + margin &&
    el.right > root.left - margin &&
    el.left < root.right + margin
  );
}

/**
 * 同步可见性兜底：元素 rect 与「视口 + 全部滚动/裁剪祖先的 rect」均在
 * rootMargin 阈值内相交才视为可见（IO root:null 裁剪语义的几何近似）。
 *
 * 为什么需要：IntersectionObserver 的首回调是异步任务 —— 挂载与回调之间文档
 * 可能被滚走（如 headless 下挂载期间焦点元素触发自动滚动），导致挂载时就在
 * 视口内的元素拿到 isIntersecting=false 且此后无交叉变化、永远不揭示。
 * 观察建立时同步判定一次，不依赖回调时序；IO 建立后仍以 IO 为准。
 */
function isElementInRevealRange(el: Element): boolean {
  if (typeof window === 'undefined') return true; // 无 window（SSR/测试态）降级：视为可见
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 && rect.height <= 0) return false; // 未布局/隐藏：交由 IO 判定
  const clips: RectLike[] = [{ top: 0, left: 0, bottom: window.innerHeight, right: window.innerWidth }];
  let node: Element | null = el.parentElement;
  while (node !== null) {
    const style = window.getComputedStyle(node);
    const oy = style.overflowY;
    const ox = style.overflowX;
    // overflow auto/scroll/hidden 的祖先都是 IO 语义下的裁剪框
    if (oy === 'auto' || oy === 'scroll' || oy === 'hidden' || ox === 'auto' || ox === 'scroll' || ox === 'hidden') {
      clips.push(node.getBoundingClientRect());
    }
    node = node.parentElement;
  }
  return clips.every((clip) => rectsIntersectWithinMargin(rect, clip, VIEWPORT_FADE_MARGIN));
}

/**
 * IntersectionObserver（rootMargin 200px）视口可见性，带挂载期同步兜底。
 * - 观察建立（layout effect，首帧绘制前）立即按几何相交判定一次：
 *   挂载即在视口内的元素首帧 visible=true，不等 IO 首回调。
 * - IO 建立后以 IO 为准：进入 → true；离开 → false；再次进入重新触发 true
 *   （重播语义不变）。无 IntersectionObserver（降级路径）全部视为可见。
 * 是否按 visible 条件卸载内容由调用方决定。
 */
export function useViewportFade<T extends Element>(): ViewportFadeHandle<T> {
  const [visible, setVisible] = useState(false);
  const elRef = useRef<T | null>(null);
  const setRef = useCallback((el: T | null): void => {
    elRef.current = el;
  }, []);
  useClientLayoutEffect(() => {
    const el = elRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true); // 降级：无 IO 全部可见
      return;
    }
    // 同步兜底（绘制前）：不依赖 IO 回调时序；IO 首回调（异步任务）随后接管并纠偏
    setVisible(isElementInRevealRange(el));
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) setVisible(entry.isIntersecting);
      },
      { rootMargin: '200px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return { ref: setRef, visible };
}

// ---------- View Transition ----------

interface ViewTransitionLike {
  readonly finished: Promise<void>;
}
type StartViewTransition = (callback: () => void) => ViewTransitionLike;

/**
 * 包裹一次 DOM 更新做视图过渡：document.startViewTransition 存在且 motion=full 时启用，
 * 否则同步执行 update。name 会临时挂到 html 的 view-transition-name 上做整页命名快照
 * （需要针对具体元素做精细过渡时，由调用方在该元素上设置同名 view-transition-name）。
 */
export function withViewTransition(name: string, update: () => void): void {
  if (typeof document === 'undefined') {
    update();
    return;
  }
  const doc = document as Document & { startViewTransition?: StartViewTransition };
  const start = doc.startViewTransition;
  if (typeof start !== 'function' || getMotionLevel() !== 'full') {
    update();
    return;
  }
  const root = document.documentElement;
  const prev = root.style.getPropertyValue('view-transition-name');
  const restore = (): void => {
    if (prev) root.style.setProperty('view-transition-name', prev);
    else root.style.removeProperty('view-transition-name');
  };
  if (name && name !== 'none') root.style.setProperty('view-transition-name', name);
  let transition: ViewTransitionLike;
  try {
    transition = start.call(doc, update);
  } catch {
    restore();
    update();
    return;
  }
  transition.finished.then(restore, restore);
}
