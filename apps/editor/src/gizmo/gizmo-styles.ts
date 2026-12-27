/**
 * 摄像机 gizmo 覆盖层样式（app 层自有样式，ff-camgizmo- 前缀）。
 * installGizmoStyles() 幂等注入（与 workspace-styles 同一模式）；
 * 动效降级由壳层全局 data-motion 规则接管（类名以 ff- 开头，
 * html[data-motion='off'/'reduced'] 时动画自动禁用）。
 */

export const GIZMO_CSS = `
/* ---------- 摄像机 gizmo 覆盖层 ---------- */

/* fixed 对齐舞台画布可视矩形（含 CSS 缩放 / 全屏 / 分栏拖动），仅手柄与徽标可交互 */
.ff-camgizmo {
  position: fixed;
  z-index: 1001; /* 全屏舞台 z-1000 之上、toast/splash 之下 */
  pointer-events: none;
  user-select: none;
}
.ff-camgizmo__svg {
  display: block;
  width: 100%;
  height: 100%;
  overflow: visible;
}
.ff-camgizmo--dragging .ff-camgizmo__hit {
  cursor: grabbing;
}

/* 取景框：摄像机可见世界范围投影（虚线） */
.ff-camgizmo__frame {
  fill: none;
  stroke: var(--ff-accent);
  stroke-width: 1.5;
  stroke-dasharray: 5 4;
  opacity: 0.9;
}
.ff-camgizmo__line {
  stroke: var(--ff-accent);
  stroke-width: 1.5;
  opacity: 0.9;
}
/* 中心十字：白色 + 投影描边保证任意背景可见 */
.ff-camgizmo__cross {
  stroke: #fff;
  stroke-width: 2;
  filter: drop-shadow(0 0 1px rgba(0, 0, 0, 0.45)) drop-shadow(0 0 1px rgba(0, 0, 0, 0.45));
}
.ff-camgizmo__marker {
  fill: var(--ff-surface);
  stroke: var(--ff-accent);
  stroke-width: 1.5;
}

/* 手柄：命中区 44×44（视觉小、命中大），触屏拖动不滚动页面 */
.ff-camgizmo__hit {
  pointer-events: auto;
  touch-action: none;
  cursor: grab;
}

/* 顶部摄像机徽标（名称 + 前后切换箭头；同场景多摄像机时循环）。
   置于画布可视区上方（不遮挡中心/旋转手柄）；徽标本体穿透点击，仅按钮可交互。 */
.ff-camgizmo__badge {
  position: absolute;
  top: -52px;
  left: 0;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  background: color-mix(in srgb, var(--ff-surface) 94%, transparent);
  border: 1px solid var(--ff-border);
  border-radius: var(--ff-radius-full);
  box-shadow: var(--ff-shadow-1);
  pointer-events: none;
  white-space: nowrap;
}
.ff-camgizmo__nav {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  padding: 0;
  background: transparent;
  border: none;
  border-radius: var(--ff-radius-sm);
  cursor: pointer;
  color: var(--ff-text-muted);
  pointer-events: auto;
}
.ff-camgizmo__nav:hover:not(:disabled) {
  color: var(--ff-text);
  background: var(--ff-surface-hover);
}
.ff-camgizmo__nav:focus-visible {
  outline: 2px solid var(--ff-accent);
  outline-offset: -2px;
}
.ff-camgizmo__nav:disabled {
  opacity: 0.35;
  cursor: default;
}
.ff-camgizmo__name {
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: var(--ff-font-size-xs);
  font-weight: 600;
  color: var(--ff-text);
  padding: 0 4px;
}
.ff-camgizmo__flip {
  transform: scaleX(-1);
}
`;

let installed = false;

/** 幂等注入 gizmo 样式（registerCameraGizmo 时调用一次）。 */
export function installGizmoStyles(): void {
  if (installed || typeof document === 'undefined') return;
  if (document.querySelector("style[data-ff-gizmo-styles]") !== null) {
    installed = true;
    return;
  }
  const style = document.createElement('style');
  style.setAttribute('data-ff-gizmo-styles', '');
  style.textContent = GIZMO_CSS;
  document.head.appendChild(style);
  installed = true;
}
