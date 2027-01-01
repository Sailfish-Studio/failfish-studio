/**
 * 工作区面板（编辑器心脏）：
 * - Tab 头「积木 / 变量 / 造型 / 声音」+ 全部 placement=center 的模块面板（如 edit.shaders）
 *   ——center 约定：center=工作区 tab 组，由本面板承载（壳层不重复渲染 center 面板）。
 * - 积木页：网格背景 / 平移缩放（状态在 uiStore.workspace）/ 视口懒加载的脚本 / 拖拽覆盖层 /
 *   右键菜单 / 便签注释 / 缩放徽标。
 * - 交互细节（拾取、吸附、长按、双指、Esc）见 workspace/drag-controller.ts。
 */
import type { PanelContribution } from '@failfish-studio/core';
import { duplicateScript, removeBlock, removeScript } from '@failfish-studio/core';
import { projectActions, useProjectStore, useUiStore } from '@failfish-studio/editor';
import { EmptyState, ICON_PATHS, Icon, type IconName, Tabs, usePanelComponent, type TabItem } from '@failfish-studio/ui';
import { useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react';
import { debuggerService } from '../services/debugger-service';
import { getHub } from '../services/hub';
import { loadNotes, saveNotes, type NoteMap } from './comments';
import { ContextMenu, type ContextMenuState } from './ContextMenu';
import { DragGhost, DragMarkers } from './DragOverlay';
import {
  getDragState,
  isDragActive,
  resetView,
  setSurface,
  subscribeDrag,
  zoomBy,
  type DragState,
} from './drag-controller';
import { ScriptStack } from './ScriptStack';
import { blockSelection } from './selection';

const GRID_STEP = 20;

function iconOf(name: string | undefined): IconName | undefined {
  return name !== undefined && name in ICON_PATHS ? (name as IconName) : undefined;
}

export function WorkspacePanel(): ReactNode {
  const hub = getHub();
  const [tab, setTab] = useState<string>('blocks');
  const [panelsVersion, bump] = useReducer((x: number) => x + 1, 0);

  useEffect(() => {
    return hub.modules.bus.on('contribution:changed', (e) => {
      if (e.kind === 'panel') bump();
    });
  }, [hub]);

  const centerPanels = useMemo(
    () =>
      hub.modules
        .getContributions('panel')
        .filter((p) => p.placement === 'center' && p.id !== 'edit.workspace')
        .sort((a, b) => (a.order ?? 100) - (b.order ?? 100) || a.title.localeCompare(b.title)),
    // panelsVersion：贡献变化时强制重算（bump 仅触发渲染，memo 依赖不变则返回旧值）
    [hub, panelsVersion],
  );

  const tabs: TabItem[] = [
    { id: 'blocks', label: '脚本', icon: 'cube' },
    ...centerPanels.map((p) => ({ id: p.id, label: p.title, icon: iconOf(p.icon) })),
  ];

  const renderPanel = (id: string): ReactNode => {
    if (id === 'blocks') return <BlocksArea />;
    const contribution = centerPanels.find((p) => p.id === id);
    if (contribution === undefined) return null;
    return <CenterTabPanel contribution={contribution} />;
  };

  return (
    <div className="ff-ed">
      <Tabs tabs={tabs} activeId={tab} onChange={setTab} renderPanel={renderPanel} />
    </div>
  );
}

function CenterTabPanel({ contribution }: { contribution: PanelContribution }): ReactNode {
  const Component = usePanelComponent(contribution.component);
  if (Component === undefined) {
    return (
      <EmptyState
        icon="grid"
        title={contribution.title}
        description={`面板组件未注册：${contribution.component}`}
      />
    );
  }
  return <Component />;
}

// ---------------- 积木工作区 ----------------

function BlocksArea(): ReactNode {
  const doc = useProjectStore((s) => s.doc);
  const selectedNodeId = useProjectStore((s) => s.selectedNodeId);
  const viewport = useUiStore((s) => s.workspace);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<DragState | null>(() => getDragState());
  const [collapsedSet, setCollapsedSet] = useState<ReadonlySet<string>>(() => new Set());
  const [menu, setMenu] = useState<ContextMenuState | null>(null);
  const [notes, setNotes] = useState<NoteMap>({});
  const selectedBlockId = useSyncExternalStore(blockSelection.subscribe, blockSelection.get);
  const highlightBlockId = useSyncExternalStore(
    (cb: () => void) => debuggerService.subscribeCurrentBlock(cb),
    () => debuggerService.getCurrentBlockId(),
    () => null,
  );

  const projectId = doc?.id ?? null;

  useEffect(() => {
    const el = surfaceRef.current;
    if (el === null) return;
    return setSurface({
      element: el,
      getDoc: () => useProjectStore.getState().doc,
      getNodeId: () => useProjectStore.getState().selectedNodeId,
      paletteRoot: () => document.querySelector<HTMLElement>('[data-ff-palette-root]'),
    });
  }, []);

  useEffect(
    () =>
      subscribeDrag(() => {
        // 拖拽状态是模块级可变对象：浅拷贝换引用，否则 React 按 Object.is 去重不重渲染
        const state = getDragState();
        setDrag(state !== null ? { ...state } : null);
      }),
    [],
  );

  useEffect(() => {
    if (projectId === null) return;
    setNotes(loadNotes(projectId));
  }, [projectId]);

  const node = doc !== null && selectedNodeId !== null ? doc.nodes[selectedNodeId] : undefined;
  const scripts = node?.scripts ?? [];

  const persistNotes = (next: NoteMap): void => {
    setNotes(next);
    if (projectId !== null) saveNotes(projectId, next);
  };

  // ---------- 右键菜单 ----------

  const openMenu = (e: ReactMouseEvent): void => {
    e.preventDefault();
    if (isDragActive()) return;
    const target = e.target as Element;
    const blockEl = target.closest<HTMLElement>('.ff-blockselect[data-block-id]');
    const scriptEl = target.closest<HTMLElement>('[data-script-id]');
    const scriptId = scriptEl?.dataset.scriptId ?? null;
    const blockId = blockEl?.dataset.blockId ?? null;
    if (scriptId === null) {
      setMenu({
        x: e.clientX,
        y: e.clientY,
        items: [{ id: 'reset-view', label: '重置视图', icon: 'grid' }],
        onSelect: (id) => {
          if (id === 'reset-view') resetView();
        },
      });
      return;
    }
    const collapsed = collapsedSet.has(scriptId);
    setMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        { id: 'delete-block', label: '删除积木', icon: 'trash', danger: true, disabled: blockId === null },
        { id: 'delete-script', label: '删除脚本', icon: 'trash', danger: true },
        { id: 'duplicate', label: '复制脚本', icon: 'plus' },
        { id: 'collapse', label: collapsed ? '展开脚本' : '折叠脚本', icon: 'layers' },
        { id: 'add-note', label: '添加注释', icon: 'file' },
        { id: 'toggle-breakpoint', label: '切换断点', icon: 'terminal', disabled: blockId === null },
      ],
      onSelect: (id) => {
        handleMenuAction(id, scriptId, blockId);
      },
    });
  };

  const handleMenuAction = (action: string, scriptId: string, blockId: string | null): void => {
    const nodeId = selectedNodeId;
    if (nodeId === null || node === undefined) return;
    switch (action) {
      case 'reset-view':
        resetView();
        break;
      case 'delete-block':
        if (blockId !== null) {
          projectActions.apply('删除积木', (d) => {
            removeBlock(d, nodeId, scriptId, blockId);
          });
        }
        break;
      case 'delete-script':
        projectActions.apply('删除脚本', (d) => {
          removeScript(d, nodeId, scriptId);
        });
        break;
      case 'duplicate': {
        const script = scripts.find((s) => s.id === scriptId);
        if (script !== undefined) {
          projectActions.apply('复制脚本', (d) => {
            duplicateScript(d, nodeId, scriptId, script.x + 48, script.y + 48);
          });
        }
        break;
      }
      case 'collapse':
        setCollapsedSet((prev) => {
          const next = new Set(prev);
          if (next.has(scriptId)) next.delete(scriptId);
          else next.add(scriptId);
          return next;
        });
        break;
      case 'add-note': {
        const script = scripts.find((s) => s.id === scriptId);
        if (script !== undefined) {
          persistNotes({
            ...notes,
            [scriptId]: { scriptId, text: '', x: script.x + 40, y: script.y - 84 },
          });
        }
        break;
      }
      case 'toggle-breakpoint':
        if (blockId !== null) projectActions.toggleBreakpoint(blockId);
        break;
      default:
        break;
    }
  };

  // 双击块 = 复制所在脚本为浮脚本
  const onDoubleClick = (e: ReactMouseEvent): void => {
    if (selectedNodeId === null || node === undefined) return;
    const blockEl = (e.target as Element).closest<HTMLElement>('.ff-blockselect[data-block-id]');
    const scriptEl = blockEl?.closest<HTMLElement>('[data-script-id]');
    const scriptId = scriptEl?.dataset.scriptId;
    if (blockEl === null || scriptId === undefined) return;
    const script = node.scripts.find((s) => s.id === scriptId);
    if (script === undefined) return;
    projectActions.apply('复制脚本', (d) => {
      duplicateScript(d, selectedNodeId, scriptId, script.x + 48, script.y + 48);
    });
  };

  const emptyState = (): ReactNode => {
    if (doc === null) {
      return (
        <div className="ff-ws__empty">
          <EmptyState icon="grid" title="未打开项目" description="先在项目管理器中打开或新建一个项目" />
        </div>
      );
    }
    if (node === undefined) {
      return (
        <div className="ff-ws__empty">
          <EmptyState
            icon="layers"
            title="选择一个节点"
            description="在左侧场景树中选择对象 / 场景 / 摄像机，即可编辑它的积木脚本"
          />
        </div>
      );
    }
    if (scripts.length === 0) {
      return (
        <div className="ff-ws__empty">
          <EmptyState icon="cube" title={`${node.name} 还没有脚本`} description="从左侧调色板拖入积木开始创作" />
        </div>
      );
    }
    return null;
  };

  return (
    <div
      ref={surfaceRef}
      className={drag !== null ? 'ff-ws ff-ws--dragging' : 'ff-ws'}
      tabIndex={-1}
      onContextMenu={openMenu}
      onDoubleClick={onDoubleClick}
      onClick={(e) => {
        if (!(e.target instanceof Element) || e.target.closest('.ff-blockselect, .ff-ws-note') === null) {
          blockSelection.set(null);
        }
      }}
      aria-label="积木工作区"
    >
      <div
        className="ff-ws__grid"
        style={{
          backgroundSize: `${GRID_STEP * viewport.zoom}px ${GRID_STEP * viewport.zoom}px`,
          backgroundPosition: `${viewport.x}px ${viewport.y}px`,
        }}
        aria-hidden="true"
      />
      <div
        className="ff-ws__layer"
        style={{ transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})` }}
      >
        {scripts.map((script) => (
          <ScriptStack
            key={script.id}
            script={script}
            nodeId={node?.id ?? ''}
            doc={doc}
            collapsed={collapsedSet.has(script.id)}
            highlightBlockId={highlightBlockId}
            selectedBlockId={selectedBlockId}
            onSelectBlock={(blockId) => {
              blockSelection.set(blockId);
            }}
          />
        ))}
        {scripts
          .filter((s) => notes[s.id] !== undefined)
          .map((s) => {
            const note = notes[s.id]!;
            return (
              <div key={`note-${s.id}`} className="ff-ws-note" style={{ left: note.x, top: note.y }}>
                <textarea
                  className="ff-ws-note__textarea"
                  value={note.text}
                  placeholder="脚本注释…"
                  aria-label={`脚本 ${s.id} 的注释`}
                  onChange={(e) => {
                    persistNotes({ ...notes, [s.id]: { ...note, text: e.currentTarget.value } });
                  }}
                />
                <div className="ff-ws-note__bar">
                  <button
                    type="button"
                    className="ff-ws-ctx__item ff-ws-ctx__item--danger"
                    style={{ minHeight: 24, padding: '2px 8px', fontSize: 'var(--ff-font-size-xs)' }}
                    onClick={() => {
                      const next = { ...notes };
                      delete next[s.id];
                      persistNotes(next);
                    }}
                  >
                    <Icon name="trash" size={12} />
                    <span>删除注释</span>
                  </button>
                </div>
              </div>
            );
          })}
      </div>
      {emptyState()}
      {drag !== null ? <DragMarkers drag={drag} /> : null}
      {drag !== null ? <DragGhost drag={drag} /> : null}
      {menu !== null ? <ContextMenu state={menu} onClose={() => setMenu(null)} /> : null}
      <div className="ff-ws__zoom" aria-hidden="true">
        <button type="button" aria-label="缩小" onClick={() => zoomBy(1 / 1.2)}>
          −
        </button>
        <span>{Math.round(viewport.zoom * 100)}%</span>
        <button type="button" aria-label="放大" onClick={() => zoomBy(1.2)}>
          +
        </button>
        <button type="button" aria-label="重置视图" onClick={() => resetView()}>
          <Icon name="grid" size={12} />
        </button>
      </div>
    </div>
  );
}
