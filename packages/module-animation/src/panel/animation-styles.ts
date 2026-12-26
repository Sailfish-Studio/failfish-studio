/**
 * module-animation 面板样式（ff-anim- 前缀，模块自有、随 registerUi 幂等注入）。
 * 颜色一律取设计系统 tokens 的 CSS 变量；未注入环境（无 document）为 no-op。
 */

export const ANIMATION_PANEL_CSS = `
.ff-anim { display: flex; flex-direction: column; height: 100%; min-height: 460px; background: var(--ff-surface); }

.ff-anim__bar { display: flex; align-items: center; gap: var(--ff-space-1); padding: var(--ff-space-2); border-bottom: 1px solid var(--ff-border); flex-wrap: wrap; }
.ff-anim__title { font-size: var(--ff-font-size-sm); font-weight: 700; color: var(--ff-text-muted); flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.ff-anim__body { display: grid; grid-template-columns: 200px 1fr 264px; flex: 1; min-height: 0; }
@media (max-width: 900px) { .ff-anim__body { grid-template-columns: 160px 1fr 220px; } }

.ff-anim__col { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
.ff-anim__col--left { border-right: 1px solid var(--ff-border); }
.ff-anim__col--right { border-left: 1px solid var(--ff-border); overflow: auto; padding: var(--ff-space-2); gap: var(--ff-space-3); }
.ff-anim__col-scroll { overflow: auto; padding: var(--ff-space-2); display: flex; flex-direction: column; gap: var(--ff-space-2); }

.ff-anim__section-title { font-size: var(--ff-font-size-sm); font-weight: 700; color: var(--ff-text); margin: 0; }
.ff-anim__section { display: flex; flex-direction: column; gap: var(--ff-space-2); }
.ff-anim__hint { font-size: var(--ff-font-size-xs); color: var(--ff-text-muted); line-height: 1.5; }
.ff-anim__row { display: flex; align-items: center; gap: var(--ff-space-2); }
.ff-anim__grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: var(--ff-space-2); }

.ff-anim__list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.ff-anim__item { display: flex; align-items: center; gap: 6px; padding: 5px 8px; border-radius: var(--ff-radius-sm); cursor: pointer; font-size: var(--ff-font-size-sm); color: var(--ff-text); border: 1px solid transparent; min-height: 32px; }
.ff-anim__item:hover { background: var(--ff-surface-hover); }
.ff-anim__item--selected { background: var(--ff-surface-hover); border-color: var(--ff-accent); }
.ff-anim__item-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.ff-anim__timeline { display: flex; flex-direction: column; flex: 1; min-height: 0; background: var(--ff-raised); }
.ff-anim__timeline-canvas { flex: 1; min-height: 0; width: 100%; display: block; touch-action: none; cursor: default; }
.ff-anim__preview { border-bottom: 1px solid var(--ff-border); display: block; width: 100%; height: 150px; flex: none; background: var(--ff-surface); }

.ff-anim__subtree { margin: 0; padding-left: 14px; list-style: none; display: flex; flex-direction: column; gap: 2px; }
.ff-anim__bone-row { display: flex; align-items: center; gap: 6px; padding: 4px 8px; border-radius: var(--ff-radius-sm); cursor: pointer; font-size: var(--ff-font-size-sm); border: 1px solid transparent; min-height: 30px; }
.ff-anim__bone-row:hover { background: var(--ff-surface-hover); }
.ff-anim__bone-row--selected { background: var(--ff-surface-hover); border-color: var(--ff-accent); }
.ff-anim__bone-row--tracked { font-weight: 600; }

.ff-anim__state-card { border: 1px solid var(--ff-border); border-radius: var(--ff-radius-md); padding: var(--ff-space-2); display: flex; flex-direction: column; gap: var(--ff-space-2); }
.ff-anim__state-card--selected { border-color: var(--ff-accent); }
.ff-anim__state-head { display: flex; align-items: center; gap: 6px; cursor: pointer; }
.ff-anim__state-name { font-weight: 700; font-size: var(--ff-font-size-sm); flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ff-anim__transition { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; border-top: 1px dashed var(--ff-border); padding-top: var(--ff-space-2); }
.ff-anim__transition-arrow { color: var(--ff-text-muted); font-size: var(--ff-font-size-xs); flex: none; }
`;

let installed = false;

/** 注入面板样式（幂等；无 DOM 环境跳过） */
export function installAnimationStyles(): void {
  if (typeof document === 'undefined') return;
  if (installed && document.querySelector("style[data-ff-animation-styles]")) return;
  let style = document.querySelector<HTMLStyleElement>("style[data-ff-animation-styles]");
  if (style === null) {
    style = document.createElement('style');
    style.setAttribute('data-ff-animation-styles', '');
    document.head.appendChild(style);
  }
  style.textContent = ANIMATION_PANEL_CSS;
  installed = true;
}
