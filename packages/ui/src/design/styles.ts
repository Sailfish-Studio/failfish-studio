/**
 * 组件样式表：全部 .ff- 前缀，颜色一律取 design tokens 的 CSS 变量
 * （积木类色也是 tokens；rgba/color-mix 只做阴影与混色，不引入新的固定色）。
 * 由 installComponentStyles() 幂等注入；installDesignTokens() 先行注入变量。
 */

export const COMPONENT_CSS = `
/* ---------- 基础 ---------- */

*, *::before, *::after { box-sizing: border-box; }

.ff-icon { display: inline-block; flex: none; vertical-align: middle; }

.ff-visually-hidden {
  position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0;
  overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0;
}

:where(
  .ff-button, .ff-icon-button, .ff-tab, .ff-menu__trigger, .ff-menu__item,
  .ff-palette__chip, .ff-palette__block, .ff-panel__head-btn,
  .ff-panel-host__rail-btn, .ff-split__divider, .ff-virtual-list,
  .ff-search-input__clear, .ff-number-field__btn, .ff-checkbox__input,
  .ff-slider__input, .ff-input, .ff-select, .ff-blockselect, .ff-dialog__close
):focus-visible {
  outline: 2px solid var(--ff-accent);
  outline-offset: 2px;
}

/* ---------- Button / IconButton ---------- */

.ff-button {
  display: inline-flex; align-items: center; justify-content: center; gap: var(--ff-space-2);
  border: 1px solid transparent; border-radius: var(--ff-radius-md);
  font: inherit; font-size: var(--ff-font-size-md); font-weight: 600;
  cursor: pointer; min-height: 32px; padding: var(--ff-space-2) var(--ff-space-4);
  user-select: none; text-decoration: none;
  transition: background var(--ff-dur-fast) var(--ff-ease-out),
    border-color var(--ff-dur-fast) var(--ff-ease-out),
    color var(--ff-dur-fast) var(--ff-ease-out);
}
.ff-button:disabled { opacity: 0.55; cursor: default; }
.ff-button--sm { min-height: 26px; padding: var(--ff-space-1) var(--ff-space-3); font-size: var(--ff-font-size-sm); }
.ff-button--lg { min-height: 40px; padding: var(--ff-space-3) var(--ff-space-5); font-size: var(--ff-font-size-lg); }
.ff-button--primary { background: var(--ff-accent-strong); color: var(--ff-on-accent-strong); }
.ff-button--primary:hover:not(:disabled) { background: var(--ff-accent-strong-hover); }
.ff-button--primary:active:not(:disabled) { background: var(--ff-accent-strong-active); }
.ff-button--secondary { background: var(--ff-raised); border-color: var(--ff-border); color: var(--ff-text); }
.ff-button--secondary:hover:not(:disabled) { background: var(--ff-surface-hover); border-color: var(--ff-border-strong); }
.ff-button--secondary:active:not(:disabled) { background: var(--ff-surface-active); }
.ff-button--ghost { background: transparent; color: var(--ff-text); }
.ff-button--ghost:hover:not(:disabled) { background: var(--ff-surface-hover); }
.ff-button--ghost:active:not(:disabled) { background: var(--ff-surface-active); }
.ff-button--danger { background: var(--ff-danger-strong); color: var(--ff-on-danger-strong); }
.ff-button--danger:hover:not(:disabled) { background: var(--ff-danger-strong-hover); }
.ff-button--danger:active:not(:disabled) { background: var(--ff-danger-strong-active); }
.ff-button__spinner { margin-right: var(--ff-space-1); }

.ff-icon-button {
  display: inline-flex; align-items: center; justify-content: center;
  width: 32px; height: 32px; min-width: 32px; min-height: 32px; padding: 0;
  border: 1px solid transparent; border-radius: var(--ff-radius-md);
  background: transparent; color: var(--ff-text-muted); cursor: pointer;
  transition: background var(--ff-dur-fast) var(--ff-ease-out),
    color var(--ff-dur-fast) var(--ff-ease-out);
}
.ff-icon-button:disabled { opacity: 0.45; cursor: default; }
.ff-icon-button:hover:not(:disabled) { background: var(--ff-surface-hover); color: var(--ff-text); }
.ff-icon-button:active:not(:disabled) { background: var(--ff-surface-active); }
.ff-icon-button--solid { background: var(--ff-raised); border-color: var(--ff-border); color: var(--ff-text); }
.ff-icon-button--danger { color: var(--ff-danger); }
.ff-icon-button--danger:hover:not(:disabled) {
  background: color-mix(in srgb, var(--ff-danger) 12%, transparent);
  color: var(--ff-danger);
}
.ff-icon-button--sm { width: 26px; height: 26px; min-width: 26px; min-height: 26px; }
.ff-icon-button--lg { width: 40px; height: 40px; min-width: 40px; min-height: 40px; }

/* ---------- Spinner / Badge / EmptyState / Toolbar ---------- */

.ff-spinner {
  width: 18px; height: 18px; flex: none; border-radius: var(--ff-radius-full);
  border: 2px solid var(--ff-border); border-top-color: var(--ff-accent);
  animation: ff-spin 0.8s linear infinite;
}
.ff-spinner--sm { width: 14px; height: 14px; border-width: 2px; }
.ff-spinner--lg { width: 28px; height: 28px; border-width: 3px; }
@keyframes ff-spin { to { transform: rotate(360deg); } }
@keyframes ff-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }
@media (prefers-reduced-motion: reduce) {
  .ff-spinner { animation: ff-pulse 1.4s ease-in-out infinite; border-top-color: var(--ff-border); }
}

.ff-badge {
  display: inline-flex; align-items: center; gap: var(--ff-space-1);
  padding: 1px 8px; border-radius: var(--ff-radius-full);
  font-size: var(--ff-font-size-xs); font-weight: 600; line-height: 18px;
  border: 1px solid transparent; white-space: nowrap;
}
.ff-badge--neutral { background: var(--ff-raised); color: var(--ff-text-muted); border-color: var(--ff-border); }
.ff-badge--accent {
  background: color-mix(in srgb, var(--ff-accent) 14%, var(--ff-surface));
  color: var(--ff-accent-strong);
  border-color: color-mix(in srgb, var(--ff-accent) 32%, transparent);
}
.ff-badge--success {
  background: color-mix(in srgb, var(--ff-success) 14%, var(--ff-surface));
  color: var(--ff-success);
  border-color: color-mix(in srgb, var(--ff-success) 32%, transparent);
}
.ff-badge--warning {
  background: color-mix(in srgb, var(--ff-warning) 16%, var(--ff-surface));
  color: var(--ff-warning);
  border-color: color-mix(in srgb, var(--ff-warning) 36%, transparent);
}
.ff-badge--danger {
  background: color-mix(in srgb, var(--ff-danger) 12%, var(--ff-surface));
  color: var(--ff-danger);
  border-color: color-mix(in srgb, var(--ff-danger) 30%, transparent);
}

.ff-empty-state {
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: var(--ff-space-2); padding: var(--ff-space-6); text-align: center; color: var(--ff-text-muted);
}
.ff-empty-state__icon { color: var(--ff-border-strong); }
.ff-empty-state__title { font-size: var(--ff-font-size-md); font-weight: 600; color: var(--ff-text); }
.ff-empty-state__desc { font-size: var(--ff-font-size-sm); max-width: 320px; line-height: 1.5; }
.ff-empty-state__action { margin-top: var(--ff-space-2); }

.ff-toolbar { display: flex; align-items: center; gap: var(--ff-space-1); }
.ff-toolbar__sep { width: 1px; height: 20px; background: var(--ff-border); margin: 0 var(--ff-space-1); flex: none; }

/* ---------- 表单 ---------- */

.ff-field { display: flex; flex-direction: column; gap: var(--ff-space-1); min-width: 0; }
.ff-field__label { font-size: var(--ff-font-size-sm); color: var(--ff-text-muted); font-weight: 600; }
.ff-field__error { color: var(--ff-danger); font-size: var(--ff-font-size-xs); }

.ff-input {
  height: 32px; padding: 0 var(--ff-space-3); width: 100%;
  background: var(--ff-surface); color: var(--ff-text);
  border: 1px solid var(--ff-border); border-radius: var(--ff-radius-md);
  font: inherit; font-size: var(--ff-font-size-md);
  transition: border-color var(--ff-dur-fast) var(--ff-ease-out);
}
.ff-input:hover:not(:disabled) { border-color: var(--ff-border-strong); }
.ff-input:focus { outline: none; border-color: var(--ff-accent); }
.ff-input:disabled { opacity: 0.55; cursor: default; background: var(--ff-raised); }
.ff-input::placeholder { color: var(--ff-text-muted); }
textarea.ff-input { height: auto; padding: var(--ff-space-2) var(--ff-space-3); resize: vertical; }
.ff-input--invalid { border-color: var(--ff-danger); }
.ff-input--invalid:focus { border-color: var(--ff-danger); }

.ff-number-field { display: inline-flex; align-items: stretch; width: 100%; }
.ff-number-field .ff-input { flex: 1; min-width: 0; text-align: right; border-radius: var(--ff-radius-md) 0 0 var(--ff-radius-md); border-right: none; }
.ff-number-field__btn {
  width: 32px; flex: none; padding: 0;
  border: 1px solid var(--ff-border); background: var(--ff-raised); color: var(--ff-text);
  cursor: pointer; display: inline-flex; align-items: center; justify-content: center;
  touch-action: none; user-select: none;
}
.ff-number-field__btn:hover:not(:disabled) { background: var(--ff-surface-hover); }
.ff-number-field__btn:active:not(:disabled) { background: var(--ff-surface-active); }
.ff-number-field__btn:disabled { opacity: 0.55; cursor: default; }
.ff-number-field__btn--minus { border-right: none; }
.ff-number-field__unit {
  display: inline-flex; align-items: center; padding: 0 var(--ff-space-2);
  border: 1px solid var(--ff-border); border-left: none; border-radius: 0 var(--ff-radius-md) var(--ff-radius-md) 0;
  background: var(--ff-raised); color: var(--ff-text-muted); font-size: var(--ff-font-size-sm);
}

.ff-select-wrap { position: relative; display: inline-flex; width: 100%; }
.ff-select {
  appearance: none; -webkit-appearance: none;
  height: 32px; width: 100%; padding: 0 var(--ff-space-5) 0 var(--ff-space-3);
  background: var(--ff-surface); color: var(--ff-text);
  border: 1px solid var(--ff-border); border-radius: var(--ff-radius-md);
  font: inherit; font-size: var(--ff-font-size-md); cursor: pointer;
}
.ff-select:hover:not(:disabled) { border-color: var(--ff-border-strong); }
.ff-select:focus { outline: none; border-color: var(--ff-accent); }
.ff-select:disabled { opacity: 0.55; cursor: default; background: var(--ff-raised); }
.ff-select__chevron { position: absolute; right: var(--ff-space-2); top: 50%; transform: translateY(-50%); pointer-events: none; color: var(--ff-text-muted); }

.ff-checkbox { display: inline-flex; align-items: center; gap: var(--ff-space-2); cursor: pointer; min-height: 32px; font-size: var(--ff-font-size-md); color: var(--ff-text); position: relative; }
.ff-checkbox--disabled { color: var(--ff-text-muted); cursor: default; }
.ff-checkbox__input { position: absolute; opacity: 0; width: 1px; height: 1px; margin: 0; }
.ff-checkbox__box {
  width: 18px; height: 18px; flex: none;
  border: 2px solid var(--ff-border-strong); border-radius: var(--ff-radius-sm);
  background: var(--ff-surface); display: inline-flex; align-items: center; justify-content: center;
  transition: background var(--ff-dur-fast) var(--ff-ease-out), border-color var(--ff-dur-fast) var(--ff-ease-out);
}
.ff-checkbox--checked .ff-checkbox__box, .ff-checkbox--indeterminate .ff-checkbox__box {
  background: var(--ff-accent-strong); border-color: var(--ff-accent-strong);
}
.ff-checkbox__check { color: var(--ff-on-accent-strong); opacity: 0; transform: scale(0.7); transition: opacity var(--ff-dur-fast) var(--ff-ease-out), transform var(--ff-dur-fast) var(--ff-ease-spring); }
.ff-checkbox--checked .ff-checkbox__check, .ff-checkbox--indeterminate .ff-checkbox__check { opacity: 1; transform: scale(1); }
.ff-checkbox__input:focus-visible + .ff-checkbox__box { outline: 2px solid var(--ff-accent); outline-offset: 2px; }

.ff-slider { display: flex; align-items: center; gap: var(--ff-space-2); width: 100%; min-height: 32px; }
.ff-slider__input {
  appearance: none; -webkit-appearance: none; flex: 1; height: 4px; margin: 0;
  background: var(--ff-border); border-radius: var(--ff-radius-full); cursor: pointer;
}
.ff-slider__input:disabled { opacity: 0.5; cursor: default; }
.ff-slider__input::-webkit-slider-thumb {
  appearance: none; -webkit-appearance: none; width: 16px; height: 16px;
  border-radius: var(--ff-radius-full); background: var(--ff-accent-strong);
  border: 2px solid var(--ff-surface); box-shadow: var(--ff-shadow-1);
}
.ff-slider__input::-moz-range-thumb {
  width: 12px; height: 12px; border-radius: var(--ff-radius-full);
  background: var(--ff-accent-strong); border: 2px solid var(--ff-surface); box-shadow: var(--ff-shadow-1);
}
.ff-slider__value { min-width: 44px; text-align: right; color: var(--ff-text-muted); font-size: var(--ff-font-size-sm); font-variant-numeric: tabular-nums; }

.ff-search-input { position: relative; display: flex; align-items: center; width: 100%; }
.ff-search-input__icon { position: absolute; left: var(--ff-space-3); color: var(--ff-text-muted); pointer-events: none; display: inline-flex; }
.ff-search-input .ff-input { padding-left: 34px; padding-right: 40px; }
.ff-search-input__clear { position: absolute; right: var(--ff-space-1); }

/* ---------- Tabs / Tooltip / Menu ---------- */

.ff-tabs { display: flex; flex-direction: column; min-height: 0; }
.ff-tabs__list { display: flex; gap: var(--ff-space-1); border-bottom: 1px solid var(--ff-border); padding: 0 var(--ff-space-2); }
.ff-tab {
  display: inline-flex; align-items: center; gap: var(--ff-space-2);
  padding: var(--ff-space-2) var(--ff-space-3); margin-bottom: -1px; min-height: 36px;
  background: transparent; border: none; border-bottom: 2px solid transparent;
  color: var(--ff-text-muted); font: inherit; font-size: var(--ff-font-size-md); font-weight: 600;
  cursor: pointer; white-space: nowrap;
  transition: color var(--ff-dur-fast) var(--ff-ease-out), background var(--ff-dur-fast) var(--ff-ease-out),
    border-color var(--ff-dur-fast) var(--ff-ease-out);
}
.ff-tab:hover { color: var(--ff-text); background: var(--ff-surface-hover); }
.ff-tab--active { color: var(--ff-accent-strong); border-bottom-color: var(--ff-accent); }
.ff-tabs__panel { flex: 1; min-height: 0; padding: var(--ff-space-3); overflow: auto; }

.ff-tooltip-host { position: relative; display: inline-flex; }
.ff-tooltip {
  position: absolute; z-index: 1200; pointer-events: none;
  background: var(--ff-raised); color: var(--ff-text);
  border: 1px solid var(--ff-border);
  padding: 4px 8px; border-radius: var(--ff-radius-sm);
  font-size: var(--ff-font-size-sm); box-shadow: var(--ff-shadow-2);
  opacity: 0; white-space: nowrap; max-width: 280px; overflow: hidden; text-overflow: ellipsis;
  transition: opacity var(--ff-dur-fast) var(--ff-ease-out);
}
.ff-tooltip--visible { opacity: 1; }
.ff-tooltip--top { bottom: calc(100% + 6px); left: 50%; transform: translateX(-50%); }
.ff-tooltip--bottom { top: calc(100% + 6px); left: 50%; transform: translateX(-50%); }
.ff-tooltip--left { right: calc(100% + 6px); top: 50%; transform: translateY(-50%); }
.ff-tooltip--right { left: calc(100% + 6px); top: 50%; transform: translateY(-50%); }

.ff-menu { position: relative; display: inline-flex; }
.ff-menu__popup {
  position: absolute; top: calc(100% + 4px); left: 0; z-index: 900; min-width: 160px;
  padding: var(--ff-space-1);
  background: var(--ff-raised); border: 1px solid var(--ff-border);
  border-radius: var(--ff-radius-md); box-shadow: var(--ff-shadow-3);
}
.ff-menu--end .ff-menu__popup { left: auto; right: 0; }
.ff-menu__item {
  display: flex; align-items: center; gap: var(--ff-space-2);
  width: 100%; min-height: 36px; padding: var(--ff-space-2) var(--ff-space-3);
  background: transparent; color: var(--ff-text); border: none; border-radius: var(--ff-radius-sm);
  font: inherit; font-size: var(--ff-font-size-md); text-align: left; cursor: pointer;
  white-space: nowrap;
}
.ff-menu__item:hover, .ff-menu__item--focused { background: var(--ff-surface-hover); }
.ff-menu__item--danger { color: var(--ff-danger); }
.ff-menu__item--disabled { color: var(--ff-text-muted); opacity: 0.6; cursor: default; }
.ff-menu__item--disabled:hover { background: transparent; }

/* ---------- Panel / Dialog ---------- */

.ff-panel {
  display: flex; flex-direction: column; min-height: 0;
  background: var(--ff-surface); border: 1px solid var(--ff-border);
  border-radius: var(--ff-radius-md); overflow: hidden;
}
.ff-panel__head {
  display: flex; align-items: center; gap: var(--ff-space-2);
  padding: var(--ff-space-2) var(--ff-space-3); background: var(--ff-raised);
  border-bottom: 1px solid var(--ff-border); flex: none;
}
.ff-panel--collapsed .ff-panel__head { border-bottom-color: transparent; }
.ff-panel__title { font-size: var(--ff-font-size-sm); font-weight: 600; flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ff-panel__actions { display: flex; align-items: center; gap: var(--ff-space-1); }
.ff-panel__body { padding: var(--ff-space-3); overflow: auto; flex: 1; min-height: 0; }
.ff-panel__body--collapsed { display: none; }
.ff-panel__chevron { transition: transform var(--ff-dur-fast) var(--ff-ease-out); }
.ff-panel--collapsed .ff-panel__chevron { transform: rotate(-90deg); }

.ff-dialog-overlay {
  position: fixed; inset: 0; z-index: 1100;
  background: color-mix(in srgb, var(--ff-text) 50%, transparent);
  display: grid; place-items: center; padding: var(--ff-space-5);
}
.ff-dialog {
  width: min(560px, 100%); max-height: calc(100vh - 64px);
  display: flex; flex-direction: column; overflow: hidden;
  background: var(--ff-surface); color: var(--ff-text);
  border: 1px solid var(--ff-border); border-radius: var(--ff-radius-lg);
  box-shadow: var(--ff-shadow-3);
}
.ff-dialog__head {
  display: flex; align-items: center; gap: var(--ff-space-2);
  padding: var(--ff-space-3) var(--ff-space-4); border-bottom: 1px solid var(--ff-border); flex: none;
}
.ff-dialog__title { font-size: var(--ff-font-size-lg); font-weight: 600; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ff-dialog__body { padding: var(--ff-space-4); overflow: auto; min-height: 0; flex: 1; }

/* ---------- SplitPane / VirtualList ---------- */

.ff-split { display: flex; width: 100%; height: 100%; min-height: 0; min-width: 0; }
.ff-split--vertical { flex-direction: column; }
.ff-split__pane { position: relative; overflow: hidden; min-width: 0; min-height: 0; }
.ff-split__divider {
  position: relative; flex: none; width: 6px; cursor: col-resize;
  background: var(--ff-border); border: none; padding: 0; touch-action: none;
  display: flex; align-items: center; justify-content: center;
  transition: background var(--ff-dur-fast) var(--ff-ease-out);
}
.ff-split__divider:hover, .ff-split__divider--active { background: var(--ff-accent); }
.ff-split--vertical .ff-split__divider { width: auto; height: 6px; cursor: row-resize; }
.ff-split__grip { width: 2px; height: 18px; border-radius: var(--ff-radius-full); background: var(--ff-surface); opacity: 0.8; }
.ff-split--vertical .ff-split__grip { width: 18px; height: 2px; }

.ff-virtual-list { overflow-y: auto; position: relative; }
.ff-virtual-list__inner { position: relative; width: 100%; }
.ff-virtual-list__window { position: absolute; top: 0; left: 0; right: 0; display: flex; flex-direction: column; }
.ff-virtual-list__row { flex: none; }
.ff-virtual-list__row--selected { background: color-mix(in srgb, var(--ff-accent) 12%, transparent); }

/* ---------- 积木（Scratch 拼接手感） ---------- */

.ff-blockstack { display: inline-flex; flex-direction: column; align-items: flex-start; }

.ff-blockselect { position: relative; display: inline-flex; flex-direction: column; align-items: flex-start; }
.ff-blockselect--selected::after {
  content: ''; position: absolute; inset: -3px;
  border: 2px solid var(--ff-accent); border-radius: var(--ff-radius-md);
  pointer-events: none;
}

.ff-block {
  --ff-block-color: var(--ff-block-neutral);
  color: var(--ff-block-text);
  font-size: var(--ff-font-size-sm); font-weight: 600;
  display: inline-flex; align-items: center;
  font-family: var(--ff-font-family);
}
.ff-block__content {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 5px 12px; white-space: nowrap; width: 100%; min-height: 30px;
}
.ff-block__text { white-space: nowrap; }
.ff-block__slot { display: inline-flex; align-items: center; }
.ff-block--compact .ff-block__content { padding: 3px 8px; min-height: 24px; gap: 3px; font-size: var(--ff-font-size-xs); }
.ff-block--compact .ff-block__socket--boolean { width: 22px; height: 14px; }

/* stack：上下榫（clip-path polygon；底部凸榫超出元素框 4px，正好落入下一块的顶部凹口） */
.ff-block--stack {
  background: var(--ff-block-color);
  clip-path: polygon(
    4px 0, 4px 4px, 16px 4px, 16px 0,
    calc(100% - 4px) 0, 100% 4px,
    100% calc(100% - 4px), calc(100% - 4px) 100%,
    16px 100%, 16px calc(100% + 4px), 4px calc(100% + 4px), 4px 100%,
    0 calc(100% - 4px), 0 4px
  );
}
/* cap：有顶凹口、无底凸榫 */
.ff-block--cap {
  background: var(--ff-block-color);
  clip-path: polygon(
    4px 0, 4px 4px, 16px 4px, 16px 0,
    calc(100% - 4px) 0, 100% 4px,
    100% calc(100% - 4px), calc(100% - 4px) 100%,
    0 calc(100% - 4px), 0 4px
  );
}
/* hat：顶部圆拱（多段折线逼近）+ 底部凸榫 */
.ff-block--hat {
  background: var(--ff-block-color);
  clip-path: polygon(
    0 22px, 2px 14px, 7px 7px, 15px 3px, 26px 0, 42px 0,
    calc(100% - 4px) 0, 100% 4px,
    100% calc(100% - 4px), calc(100% - 4px) 100%,
    16px 100%, 16px calc(100% + 4px), 4px calc(100% + 4px), 4px 100%,
    0 calc(100% - 4px)
  );
}
.ff-block--hat .ff-block__content { padding-top: 16px; }
.ff-block--hat.ff-block--compact .ff-block__content { padding-top: 12px; }
/* reporter：胶囊 */
.ff-block--reporter { background: var(--ff-block-color); border-radius: var(--ff-radius-full); }
.ff-block--reporter .ff-block__content { padding: 3px 12px; min-height: 24px; }
/* boolean：六角 */
.ff-block--boolean {
  background: var(--ff-block-color);
  clip-path: polygon(8px 0, calc(100% - 8px) 0, 100% 50%, calc(100% - 8px) 100%, 8px 100%, 0 50%);
}
.ff-block--boolean .ff-block__content { padding: 3px 16px; min-height: 24px; }

/* C 块：头（顶凹口）+ 左立柱 + 分支区 + 中间横条（否则…）+ 底横条（底凸榫） */
.ff-block--c { display: inline-flex; flex-direction: column; align-items: stretch; }
.ff-block--c .ff-block__head {
  background: var(--ff-block-color);
  clip-path: polygon(4px 0, 4px 4px, 16px 4px, 16px 0, calc(100% - 4px) 0, 100% 4px, 100% 100%, 0 100%, 0 4px);
}
.ff-block__body { display: flex; align-items: stretch; }
.ff-block__pillar { width: 16px; flex: none; background: var(--ff-block-color); }
.ff-block__branch { padding: 4px 10px 6px 4px; min-width: 56px; display: flex; flex-direction: column; align-items: flex-start; }
.ff-block__branch-empty { min-height: 24px; }
.ff-block__bar { background: var(--ff-block-color); }
.ff-block__foot {
  height: 16px; flex: none; background: var(--ff-block-color);
  clip-path: polygon(
    0 0, 100% 0, 100% calc(100% - 4px), calc(100% - 4px) 100%,
    16px 100%, 16px calc(100% + 4px), 4px calc(100% + 4px), 4px 100%,
    0 calc(100% - 4px)
  );
}
.ff-block--c.ff-block--compact .ff-block__pillar { width: 12px; }
.ff-block--c.ff-block--compact .ff-block__foot { height: 12px; }

/* 调试高亮：外发光描边（drop-shadow 跟随 clip-path 轮廓） */
.ff-block--highlight {
  filter: drop-shadow(0 0 1px var(--ff-accent)) drop-shadow(0 0 7px var(--ff-accent));
}
/* 缺失积木 */
.ff-block--missing {
  display: inline-flex; align-items: center;
  border: 2px dashed var(--ff-danger); color: var(--ff-danger);
  border-radius: var(--ff-radius-sm); padding: 3px 10px;
  background: var(--ff-surface);
  background: color-mix(in srgb, var(--ff-danger) 8%, var(--ff-surface));
  font-size: var(--ff-font-size-sm); font-weight: 600; white-space: nowrap;
}

/* 积木输入槽 */
.ff-block__input {
  background: var(--ff-block-input-bg); color: var(--ff-block-input-text);
  border: 1px solid var(--ff-block-input-border);
  border-radius: var(--ff-radius-full);
  height: 20px; min-width: 40px; padding: 0 8px;
  font: inherit; font-size: var(--ff-font-size-sm); font-weight: 500;
  text-align: center; flex: none;
}
.ff-block__input:focus { outline: 2px solid var(--ff-accent); outline-offset: 1px; }
.ff-block__input--string { border-radius: var(--ff-radius-sm); min-width: 60px; text-align: left; }
.ff-block__select {
  appearance: none; -webkit-appearance: none;
  background: var(--ff-block-select-bg); color: var(--ff-block-text);
  border: none; border-radius: var(--ff-radius-full);
  height: 20px; padding: 0 20px 0 8px; max-width: 140px;
  font: inherit; font-size: var(--ff-font-size-sm); font-weight: 500;
  cursor: pointer; flex: none; text-overflow: ellipsis;
}
.ff-block__select:focus-visible { outline: 2px solid var(--ff-accent); outline-offset: 1px; }
.ff-block__socket--boolean {
  width: 28px; height: 18px; flex: none;
  clip-path: polygon(6px 0, calc(100% - 6px) 0, 100% 50%, calc(100% - 6px) 100%, 6px 100%, 0 50%);
  background: var(--ff-block-socket);
}
.ff-block__color {
  width: 20px; height: 20px; flex: none; padding: 0; border: 2px solid var(--ff-block-input-bg);
  border-radius: var(--ff-radius-full); background: var(--ff-raised); cursor: pointer;
}
.ff-block__color:focus-visible { outline: 2px solid var(--ff-accent); outline-offset: 1px; }
.ff-block__angle-unit { color: var(--ff-block-text); }
/* 调色板纯展示模式：内部控件不响应指针、不进 tab 序 */
.ff-block--display .ff-block__input,
.ff-block--display .ff-block__select,
.ff-block--display .ff-block__color { pointer-events: none; }

/* ---------- 调色板 ---------- */

.ff-palette { display: flex; height: 100%; min-height: 0; background: var(--ff-surface); }
.ff-palette__rail {
  width: 148px; flex: none; overflow-y: auto;
  padding: var(--ff-space-2); background: var(--ff-raised);
  border-right: 1px solid var(--ff-border);
  display: flex; flex-direction: column; gap: var(--ff-space-1);
}
.ff-palette__chip {
  display: flex; align-items: center; gap: var(--ff-space-2); width: 100%;
  padding: var(--ff-space-2); min-height: 36px;
  background: transparent; color: var(--ff-text); border: none; border-radius: var(--ff-radius-md);
  font: inherit; font-size: var(--ff-font-size-sm); font-weight: 600;
  cursor: pointer; text-align: left;
}
.ff-palette__chip:hover { background: var(--ff-surface-hover); }
.ff-palette__chip-dot { width: 10px; height: 10px; border-radius: var(--ff-radius-full); flex: none; }
.ff-palette__chip-label { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ff-palette__chip-count { font-size: var(--ff-font-size-xs); color: var(--ff-text-muted); font-weight: 400; }
.ff-palette__body { flex: 1; min-width: 0; overflow-y: auto; padding: var(--ff-space-2); }
.ff-palette__section { margin-bottom: var(--ff-space-3); }
.ff-palette__section-head { margin-bottom: var(--ff-space-2); }
.ff-palette__grid { display: grid; grid-template-columns: minmax(150px, max-content); justify-content: start; gap: var(--ff-space-2); }
.ff-palette__block {
  display: flex; align-items: center; min-height: 44px;
  padding: var(--ff-space-1); border-radius: var(--ff-radius-sm);
  cursor: grab; user-select: none;
}
.ff-palette__block:hover { background: var(--ff-surface-hover); }
.ff-palette__block:active { cursor: grabbing; }
.ff-palette__empty { padding: var(--ff-space-4); }

/* ---------- PanelHost ---------- */

.ff-panel-host { display: flex; height: 100%; min-height: 0; background: var(--ff-surface); overflow: hidden; }
.ff-panel-host__rail {
  display: flex; flex-direction: column; gap: var(--ff-space-1);
  width: 160px; flex: none; overflow-y: auto;
  padding: var(--ff-space-2); background: var(--ff-raised);
  border-right: 1px solid var(--ff-border);
}
.ff-panel-host--right .ff-panel-host__rail { order: 2; border-right: none; border-left: 1px solid var(--ff-border); }
.ff-panel-host__rail-btn {
  display: flex; align-items: center; gap: var(--ff-space-2); width: 100%;
  padding: var(--ff-space-2); min-height: 36px;
  background: transparent; border: none; border-radius: var(--ff-radius-md);
  color: var(--ff-text-muted); font: inherit; font-size: var(--ff-font-size-sm); font-weight: 600;
  cursor: pointer; text-align: left;
}
.ff-panel-host__rail-btn:hover { background: var(--ff-surface-hover); color: var(--ff-text); }
.ff-panel-host__rail-btn--active {
  background: color-mix(in srgb, var(--ff-accent) 14%, transparent);
  color: var(--ff-accent-strong);
}
.ff-panel-host__rail-btn-label { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ff-panel-host__content { flex: 1; min-width: 0; min-height: 0; overflow: hidden; position: relative; }
.ff-panel-host__panel { height: 100%; overflow: auto; }
.ff-panel-host__placeholder {
  margin: var(--ff-space-3); padding: var(--ff-space-4);
  border: 1px dashed var(--ff-border-strong); border-radius: var(--ff-radius-md);
  color: var(--ff-text-muted); font-size: var(--ff-font-size-sm);
}
.ff-panel-host--accordion { flex-direction: column; gap: var(--ff-space-2); padding: var(--ff-space-2); overflow-y: auto; }
.ff-panel-host--accordion .ff-panel-host__rail { display: none; }
.ff-panel-host--accordion .ff-panel-host__content { overflow: visible; }

/* ---------- Stage ---------- */

.ff-stage { position: relative; display: flex; width: 100%; height: 100%; overflow: hidden; background: var(--ff-raised); border-radius: var(--ff-radius-md); }
.ff-stage--fullscreen { position: fixed; inset: 0; z-index: 1000; border-radius: 0; }
.ff-stage__viewport {
  position: absolute; inset: 0; display: grid; place-items: center; overflow: hidden;
  background: color-mix(in srgb, var(--ff-border) 30%, var(--ff-surface));
  background-image: repeating-conic-gradient(
    color-mix(in srgb, var(--ff-border) 22%, transparent) 0% 25%,
    transparent 0% 50%
  );
  background-size: 16px 16px;
}
.ff-stage__surface { position: relative; flex: none; transform-origin: center center; }
.ff-stage__canvas { display: block; width: 100%; height: 100%; }
.ff-stage__fps {
  position: absolute; top: var(--ff-space-2); left: var(--ff-space-2); z-index: 2;
  font: inherit; font-size: var(--ff-font-size-xs); font-weight: 700;
  color: var(--ff-text); background: var(--ff-surface);
  border: 1px solid var(--ff-border); border-radius: var(--ff-radius-sm);
  padding: 1px 8px; font-variant-numeric: tabular-nums; pointer-events: none;
}
.ff-stage__tools { position: absolute; top: var(--ff-space-2); right: var(--ff-space-2); z-index: 2; display: flex; gap: var(--ff-space-1); }

/* ---------- View Transition ---------- */

::view-transition-group(*) { animation-duration: var(--ff-dur-mid); }

/* ---------- 触屏目标 ≥44×44 ---------- */

@media (pointer: coarse) {
  .ff-button, .ff-button--sm { min-height: 44px; }
  .ff-button--lg { min-height: 48px; }
  .ff-icon-button, .ff-icon-button--sm { width: 44px; height: 44px; min-width: 44px; min-height: 44px; }
  .ff-icon-button--lg { width: 48px; height: 48px; min-width: 48px; min-height: 48px; }
  .ff-tab { min-height: 44px; }
  .ff-menu__item { min-height: 44px; }
  .ff-palette__chip { min-height: 44px; }
  .ff-palette__block { min-height: 48px; }
  .ff-panel-host__rail-btn { min-height: 44px; }
  .ff-number-field__btn { width: 44px; }
  .ff-checkbox { min-height: 44px; }
  .ff-slider { min-height: 44px; }
  .ff-search-input__clear { min-width: 44px; min-height: 44px; }
  .ff-toolbar__sep { margin: 0 var(--ff-space-2); }
  .ff-split__divider { width: 44px; background: transparent; }
  .ff-split--vertical .ff-split__divider { width: auto; height: 44px; }
  .ff-split__divider::before {
    content: ''; position: absolute; left: 50%; top: 0; bottom: 0; width: 6px;
    transform: translateX(-50%); background: var(--ff-border); border-radius: var(--ff-radius-full);
  }
  .ff-split__divider:hover::before, .ff-split__divider--active::before { background: var(--ff-accent); }
  .ff-split--vertical .ff-split__divider::before { left: 0; right: 0; top: 50%; bottom: auto; height: 6px; width: auto; transform: translateY(-50%); }
}

/* ---------- 动效降级（CSS 层；JS 层见 motion.ts） ---------- */

@media (prefers-reduced-motion: reduce) {
  [class^='ff-'], [class*=' ff-'] {
    transition-duration: 0.01ms !important;
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    scroll-behavior: auto !important;
  }
}
html[data-motion='off'] [class^='ff-'], html[data-motion='off'] [class*=' ff-'],
html[data-motion='reduced'] [class^='ff-'], html[data-motion='reduced'] [class*=' ff-'] {
  transition: none !important;
  animation: none !important;
  scroll-behavior: auto !important;
}
`;

/** 安装组件样式（幂等）。先 installDesignTokens() 再调用本函数。 */
export function installComponentStyles(): void {
  if (typeof document === 'undefined') return;
  if (document.querySelector("style[data-ff-styles]")) return;
  const style = document.createElement('style');
  style.setAttribute('data-ff-styles', '');
  style.textContent = COMPONENT_CSS;
  document.head.appendChild(style);
}
