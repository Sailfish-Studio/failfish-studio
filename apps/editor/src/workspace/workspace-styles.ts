/**
 * 编辑器工作区与全部编辑面板的样式（app 层自有样式，ff-ws-/ff-ed- 前缀）。
 * 由 installWorkspaceStyles() 幂等注入（styles.css 归壳层所有，此处不占用）。
 */

export const WORKSPACE_CSS = `
/* ---------- 工作区表面 ---------- */

.ff-ws {
  position: relative; height: 100%; overflow: hidden;
  background: var(--ff-surface); cursor: grab; touch-action: none; user-select: none;
  outline: none;
}
.ff-ws--dragging { cursor: grabbing; }
.ff-ws__grid {
  position: absolute; inset: 0; pointer-events: none;
  background-image:
    linear-gradient(to right, color-mix(in srgb, var(--ff-border) 55%, transparent) 1px, transparent 1px),
    linear-gradient(to bottom, color-mix(in srgb, var(--ff-border) 55%, transparent) 1px, transparent 1px);
}
.ff-ws__layer { position: absolute; top: 0; left: 0; transform-origin: 0 0; will-change: transform; }

.ff-ws__script { position: absolute; }
.ff-ws__script-enter { opacity: 1; }
.ff-ws__placeholder-blocks {
  display: flex; align-items: center; justify-content: center;
  min-width: 120px; border-radius: var(--ff-radius-md);
  border: 1px dashed var(--ff-border-strong); color: var(--ff-text-muted);
  font-size: var(--ff-font-size-xs);
}
.ff-ws__collapsed-tag {
  margin-top: 2px; display: inline-flex; align-items: center; gap: 4px;
  font-size: var(--ff-font-size-xs); color: var(--ff-text-muted);
  background: var(--ff-raised); border: 1px solid var(--ff-border);
  border-radius: var(--ff-radius-full); padding: 1px 10px;
}

/* 吸附高亮 */
.ff-ws__marker {
  position: absolute; height: 4px; z-index: 6; pointer-events: none;
  border-radius: var(--ff-radius-full);
  background: var(--ff-accent-strong);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--ff-accent) 45%, transparent);
}
.ff-ws__hl-branch {
  position: absolute; z-index: 5; pointer-events: none;
  border: 2px dashed var(--ff-accent); border-radius: var(--ff-radius-sm);
  background: color-mix(in srgb, var(--ff-accent) 10%, transparent);
}
.ff-ws__hl-socket {
  position: absolute; z-index: 7; pointer-events: none;
  border: 2px solid var(--ff-accent-strong); border-radius: var(--ff-radius-full);
  box-shadow: 0 0 6px color-mix(in srgb, var(--ff-accent) 60%, transparent);
}

/* 拖影（body portal，fixed） */
.ff-ws-ghost {
  position: fixed; z-index: 2000; pointer-events: none;
  transform: translate(-12px, -12px) scale(1.02);
  filter: drop-shadow(0 6px 14px rgba(0, 0, 0, 0.28));
  opacity: 0.92;
}
.ff-ws-ghost--trash { opacity: 0.45; filter: grayscale(0.8); }
.ff-ws-ghost__hint {
  position: fixed; z-index: 2000; pointer-events: none;
  transform: translate(-50%, 24px);
  background: var(--ff-raised); color: var(--ff-text);
  border: 1px solid var(--ff-border); border-radius: var(--ff-radius-sm);
  font-size: var(--ff-font-size-xs); padding: 2px 8px; white-space: nowrap;
  box-shadow: var(--ff-shadow-2);
}

/* 调色板删除区提示 */
[data-ff-palette-root] { position: relative; }
[data-ff-palette-root].ff-ws-trash::after {
  content: '拖到此处删除'; position: absolute; inset: 6px; z-index: 20;
  display: flex; align-items: center; justify-content: center;
  border: 2px dashed var(--ff-danger); border-radius: var(--ff-radius-md);
  color: var(--ff-danger); font-size: var(--ff-font-size-md); font-weight: 700;
  background: color-mix(in srgb, var(--ff-danger) 10%, var(--ff-surface));
  pointer-events: none;
}

/* 缩放徽标 */
.ff-ws__zoom {
  position: absolute; left: var(--ff-space-2); bottom: var(--ff-space-2); z-index: 8;
  display: inline-flex; align-items: center; gap: 4px;
  background: var(--ff-raised); color: var(--ff-text-muted);
  border: 1px solid var(--ff-border); border-radius: var(--ff-radius-sm);
  font-size: var(--ff-font-size-xs); padding: 2px 6px;
  font-variant-numeric: tabular-nums;
}
.ff-ws__zoom button {
  border: none; background: transparent; color: var(--ff-text-muted);
  cursor: pointer; font: inherit; padding: 2px 6px; border-radius: var(--ff-radius-sm);
  min-height: 24px;
}
.ff-ws__zoom button:hover { background: var(--ff-surface-hover); color: var(--ff-text); }

/* 空态 */
.ff-ws__empty { position: absolute; inset: 0; display: grid; place-items: center; pointer-events: none; }

/* 便签 */
.ff-ws-note {
  position: absolute; z-index: 4; width: 200px; min-height: 60px;
  background: color-mix(in srgb, var(--ff-warning) 22%, #fffdf3);
  border: 1px solid color-mix(in srgb, var(--ff-warning) 45%, transparent);
  border-radius: var(--ff-radius-md); box-shadow: var(--ff-shadow-1);
  padding: 6px; display: flex; flex-direction: column; gap: 4px;
}
.ff-ws-note__textarea {
  width: 100%; min-height: 44px; resize: vertical;
  background: transparent; border: none; outline: none;
  font: inherit; font-size: var(--ff-font-size-sm); color: #3a3620;
}
.ff-ws-note__bar { display: flex; justify-content: flex-end; }

/* 右键菜单 */
.ff-ws-ctx {
  position: fixed; z-index: 1500; min-width: 168px;
  background: var(--ff-raised); border: 1px solid var(--ff-border);
  border-radius: var(--ff-radius-md); box-shadow: var(--ff-shadow-3); padding: var(--ff-space-1);
}
.ff-ws-ctx__item {
  display: flex; align-items: center; gap: var(--ff-space-2);
  width: 100%; min-height: 36px; padding: var(--ff-space-2) var(--ff-space-3);
  background: transparent; border: none; border-radius: var(--ff-radius-sm);
  color: var(--ff-text); font: inherit; font-size: var(--ff-font-size-md);
  text-align: left; cursor: pointer; white-space: nowrap;
}
.ff-ws-ctx__item:hover { background: var(--ff-surface-hover); }
.ff-ws-ctx__item--danger { color: var(--ff-danger); }

/* ---------- 面板通用 ---------- */

/* 面板根：父级给出确定高度时填满；accordion 等不定高容器回退最小高度（可滚动） */
.ff-ed { display: flex; flex-direction: column; height: 100%; min-height: 420px; }
/* Tabs 根（ui 组件）在面板根内撑满剩余空间 */
.ff-ed > .ff-tabs { flex: 1; min-height: 0; }
.ff-ed__scroll { flex: 1; min-height: 0; overflow: auto; padding: var(--ff-space-3); display: flex; flex-direction: column; gap: var(--ff-space-3); }
.ff-ed__bar { display: flex; align-items: center; gap: var(--ff-space-1); padding: var(--ff-space-2); border-bottom: 1px solid var(--ff-border); flex-wrap: wrap; }
.ff-ed__title { font-size: var(--ff-font-size-sm); font-weight: 700; color: var(--ff-text-muted); flex: 1; min-width: 0; }
.ff-ed__section-title { font-size: var(--ff-font-size-sm); font-weight: 700; color: var(--ff-text); }
.ff-ed__row { display: flex; align-items: center; gap: var(--ff-space-2); }
.ff-ed__grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: var(--ff-space-2); }
.ff-ed__grid3 { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: var(--ff-space-2); }
.ff-ed__hint { font-size: var(--ff-font-size-xs); color: var(--ff-text-muted); line-height: 1.5; }
.ff-ed__warn {
  display: flex; align-items: flex-start; gap: var(--ff-space-2);
  background: color-mix(in srgb, var(--ff-warning) 14%, var(--ff-surface));
  border: 1px solid color-mix(in srgb, var(--ff-warning) 40%, transparent);
  border-radius: var(--ff-radius-md); padding: var(--ff-space-2) var(--ff-space-3);
  color: var(--ff-text); font-size: var(--ff-font-size-xs); line-height: 1.5;
}
.ff-ed__table { width: 100%; border-collapse: collapse; font-size: var(--ff-font-size-sm); }
.ff-ed__table th {
  text-align: left; font-weight: 600; color: var(--ff-text-muted);
  font-size: var(--ff-font-size-xs); padding: 4px 8px; border-bottom: 1px solid var(--ff-border);
  position: sticky; top: 0; background: var(--ff-surface); z-index: 1;
}
.ff-ed__table td { padding: 4px 8px; border-bottom: 1px solid var(--ff-border); vertical-align: middle; }
.ff-ed__table tr:hover td { background: var(--ff-surface-hover); }
.ff-ed__table input, .ff-ed__table select {
  font: inherit; font-size: var(--ff-font-size-sm);
  background: var(--ff-raised); color: var(--ff-text);
  border: 1px solid var(--ff-border); border-radius: var(--ff-radius-sm);
  padding: 2px 6px; min-height: 28px; width: 100%;
}
.ff-ed__color { width: 32px; height: 28px; padding: 1px; border: 1px solid var(--ff-border); border-radius: var(--ff-radius-sm); background: var(--ff-raised); }

/* ---------- 调色板面板 ---------- */

.ff-pal { display: flex; flex-direction: column; height: 100%; min-height: 0; }
.ff-pal__search { padding: var(--ff-space-2) var(--ff-space-2) 0; }
.ff-pal__warn { padding: var(--ff-space-2); }
.ff-pal__body { flex: 1; min-height: 0; }
/* 编辑器布局：PanelHost 已有左侧面板导航轨，调色板内侧类导航重复占位——隐藏之
   （分类仍经分节头 chip 可见，全部积木平铺滚动） */
.ff-pal .ff-palette__rail { display: none; }
/* 窄栏下放低块网格下限，避免横向滚动 */
.ff-pal .ff-palette__grid { grid-template-columns: minmax(120px, max-content); }

/* ---------- 场景树 ---------- */

.ff-tree { flex: 1; min-height: 0; overflow: auto; padding: var(--ff-space-2); }
.ff-tree__row {
  position: relative; display: flex; align-items: center; gap: 4px;
  min-height: 34px; border-radius: var(--ff-radius-sm); padding-right: 4px;
}
.ff-tree__row:hover { background: var(--ff-surface-hover); }
.ff-tree__row--selected { background: color-mix(in srgb, var(--ff-accent) 16%, transparent); }
.ff-tree__caret { border: none; background: transparent; cursor: pointer; width: 20px; min-width: 20px; height: 20px; padding: 0; display: inline-flex; align-items: center; justify-content: center; color: var(--ff-text-muted); }
.ff-tree__caret:hover { color: var(--ff-text); }
.ff-tree__icon { color: var(--ff-text-muted); flex: none; }
.ff-tree__name { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: var(--ff-font-size-sm); }
.ff-tree__row--drop-inside { outline: 2px dashed var(--ff-accent); outline-offset: -2px; border-radius: var(--ff-radius-sm); }
.ff-tree__row--drop-above::before, .ff-tree__row--drop-below::after {
  content: ''; position: absolute; left: 8px; right: 8px; height: 3px;
  background: var(--ff-accent-strong); border-radius: var(--ff-radius-full);
}
.ff-tree__row--drop-above::before { top: -2px; }
.ff-tree__row--drop-below::after { bottom: -2px; }
.ff-tree__rename { font: inherit; font-size: var(--ff-font-size-sm); min-width: 0; flex: 1; background: var(--ff-surface); color: var(--ff-text); border: 1px solid var(--ff-accent); border-radius: var(--ff-radius-sm); padding: 2px 6px; }

/* ---------- 调试器 ---------- */

.ff-dbg__threads, .ff-dbg__breakpoints { display: flex; flex-direction: column; gap: 2px; }
.ff-dbg__thread {
  display: flex; align-items: center; gap: var(--ff-space-2);
  padding: 3px 6px; border-radius: var(--ff-radius-sm); font-size: var(--ff-font-size-xs);
  cursor: pointer; border: 1px solid transparent; text-align: left;
  background: transparent; color: var(--ff-text); font-family: inherit; width: 100%;
  min-height: 30px;
}
.ff-dbg__thread:hover { background: var(--ff-surface-hover); }
.ff-dbg__thread--ended { opacity: 0.5; }
.ff-dbg__metric { display: flex; justify-content: space-between; font-size: var(--ff-font-size-sm); padding: 2px 0; }
.ff-dbg__metric dd { margin: 0; font-variant-numeric: tabular-nums; color: var(--ff-text); font-weight: 600; }
.ff-dbg__meter { font-size: var(--ff-font-size-xs); color: var(--ff-text-muted); font-variant-numeric: tabular-nums; }

/* ---------- 造型编辑器 ---------- */

.ff-cost { display: flex; flex: 1; min-height: 0; }
.ff-cost__list { width: 168px; flex: none; display: flex; flex-direction: column; border-right: 1px solid var(--ff-border); }
.ff-cost__items { flex: 1; min-height: 0; overflow: auto; padding: var(--ff-space-2); display: flex; flex-direction: column; gap: var(--ff-space-2); }
.ff-cost__item {
  display: flex; align-items: center; gap: var(--ff-space-2); width: 100%;
  padding: var(--ff-space-2); min-height: 44px; border-radius: var(--ff-radius-md);
  border: 1px solid var(--ff-border); background: var(--ff-surface);
  cursor: pointer; text-align: left; font: inherit; color: var(--ff-text);
}
.ff-cost__item--active { border-color: var(--ff-accent); background: color-mix(in srgb, var(--ff-accent) 10%, var(--ff-surface)); }
.ff-cost__thumb { width: 36px; height: 36px; flex: none; border-radius: var(--ff-radius-sm); background: var(--ff-raised); }
.ff-cost__name { font-size: var(--ff-font-size-sm); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ff-cost__editor { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.ff-cost__stage { flex: 1; min-height: 0; display: grid; place-items: center; overflow: hidden; position: relative; background: var(--ff-raised); }

/* ---------- 音频编辑器 ---------- */

.ff-snd__wave-wrap { position: relative; width: 100%; height: 140px; background: var(--ff-raised); border: 1px solid var(--ff-border); border-radius: var(--ff-radius-md); overflow: hidden; touch-action: none; }
.ff-snd__wave { display: block; width: 100%; height: 100%; cursor: crosshair; }
.ff-snd__sel { position: absolute; top: 0; bottom: 0; background: color-mix(in srgb, var(--ff-accent) 24%, transparent); border-inline: 1px solid var(--ff-accent); pointer-events: none; }
.ff-snd__items { width: 100%; }

/* ---------- 舞台面板 ---------- */

.ff-stagepanel { display: flex; flex-direction: column; height: 100%; min-height: 0; }
.ff-stagepanel__frame { flex: 1; min-height: 0; }
`;

let installed = false;

/** 幂等注入工作区样式（registerEditorPanels 时调用一次）。 */
export function installWorkspaceStyles(): void {
  if (installed || typeof document === 'undefined') return;
  if (document.querySelector("style[data-ff-ws-styles]") !== null) {
    installed = true;
    return;
  }
  const style = document.createElement('style');
  style.setAttribute('data-ff-ws-styles', '');
  style.textContent = WORKSPACE_CSS;
  document.head.appendChild(style);
  installed = true;
}
