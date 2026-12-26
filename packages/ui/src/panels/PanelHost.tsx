/**
 * 面板宿主：按 placement 渲染 core 注册表中的 PanelContribution。
 * - 组件通过 registerPanelComponent(id, load) 注册（模块级 Map，重复注册覆盖 → 支持热替换）
 * - left / right：竖排标签 + 单激活内容（tabs 模式）；center：全展开折叠面板（accordion）
 * - modal / toolbar：不渲染（由 Dialog 层 / 工具栏层负责）
 * - 面板进出经 withViewTransition('ff-panel') 做视图过渡，降级时瞬时切换
 * - 未注册组件的 contribution 渲染占位提示，不崩溃
 */
import type { PanelContribution } from '@failfish-studio/core';
import { createContext, useContext, useMemo } from 'react';
import type { ComponentType, ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { cx } from '../design/cx';
import { withViewTransition } from '../design/motion';
import { Icon, ICON_PATHS, type IconName } from '../components/Icon';
import { Panel } from '../components/Panel';

type PanelLoader = () => ComponentType;

const panelRegistry = new Map<string, PanelLoader>();

/** 注册面板组件（重复注册覆盖，支持热替换）。 */
export function registerPanelComponent(id: string, load: PanelLoader): void {
  panelRegistry.set(id, load);
}

export const PanelComponentsContext = createContext<ReadonlyMap<string, PanelLoader>>(panelRegistry);

/** 读取面板组件；未注册或加载失败返回 undefined（由宿主渲染占位）。 */
export function usePanelComponent(id: string): ComponentType | undefined {
  const registry = useContext(PanelComponentsContext);
  return useMemo(() => {
    const load = registry.get(id);
    if (!load) return undefined;
    try {
      return load();
    } catch {
      return undefined;
    }
  }, [registry, id]);
}

export interface PanelHostProps {
  panels: readonly PanelContribution[];
  placement: string;
  state: { activePanel?: string };
  onSelect?(id: string): void;
  /** left/right 的布局模式：tabs（默认，竖排标签+单激活）或 accordion（全展开折叠面板） */
  mode?: 'tabs' | 'accordion';
  className?: string;
}

const iconOf = (name: string | undefined): IconName =>
  name && name in ICON_PATHS ? (name as IconName) : 'grid';

export function PanelHost({ panels, placement, state, onSelect, mode = 'tabs', className }: PanelHostProps) {
  const mine = useMemo(
    () =>
      panels
        .filter((p) => p.placement === placement)
        .sort((a, b) => (a.order ?? 100) - (b.order ?? 100) || a.title.localeCompare(b.title)),
    [panels, placement],
  );

  const activeId = state.activePanel ?? mine[0]?.id;
  const selectPanel = (id: string): void => {
    if (id === activeId || !onSelect) return;
    withViewTransition('ff-panel', () => {
      flushSync(() => {
        onSelect(id);
      });
    });
  };

  if (placement === 'modal' || placement === 'toolbar') return null;
  if (mine.length === 0) return null;

  const accordion = mode === 'accordion' || placement === 'center';
  if (accordion) {
    return (
      <div className={cx('ff-panel-host', 'ff-panel-host--accordion', className)}>
        {mine.map((p) => (
          <AccordionPanel
            key={p.id}
            contribution={p}
            expanded={p.id === activeId}
            onSelect={selectPanel}
          />
        ))}
      </div>
    );
  }

  const tablistId = (id: string): string => `ff-panel-tab-${id}`;
  const panelId = (id: string): string => `ff-panel-panel-${id}`;
  const focusTab = (index: number): void => {
    document.getElementById(tablistId(mine[index].id))?.focus();
  };
  const move = (delta: number): void => {
    const current = Math.max(
      0,
      mine.findIndex((p) => p.id === activeId),
    );
    const next = (current + delta + mine.length) % mine.length;
    selectPanel(mine[next].id);
    focusTab(next);
  };

  return (
    <div className={cx('ff-panel-host', placement === 'right' && 'ff-panel-host--right', className)}>
      <div
        role="tablist"
        aria-orientation="vertical"
        className="ff-panel-host__rail"
        onKeyDown={(e) => {
          switch (e.key) {
            case 'ArrowDown':
              e.preventDefault();
              move(1);
              break;
            case 'ArrowUp':
              e.preventDefault();
              move(-1);
              break;
            case 'Home':
              e.preventDefault();
              selectPanel(mine[0].id);
              focusTab(0);
              break;
            case 'End':
              e.preventDefault();
              selectPanel(mine[mine.length - 1].id);
              focusTab(mine.length - 1);
              break;
            default:
              break;
          }
        }}
      >
        {mine.map((p) => {
          const active = p.id === activeId;
          return (
            <button
              key={p.id}
              id={tablistId(p.id)}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={panelId(p.id)}
              tabIndex={active ? 0 : -1}
              className={cx('ff-panel-host__rail-btn', active && 'ff-panel-host__rail-btn--active')}
              onClick={() => selectPanel(p.id)}
            >
              <Icon name={iconOf(p.icon)} size={15} />
              <span className="ff-panel-host__rail-btn-label">{p.title}</span>
            </button>
          );
        })}
      </div>
      <div className="ff-panel-host__content">
        {activeId !== undefined
          ? mine
              .filter((p) => p.id === activeId)
              .map((p) => <PanelHostPanel key={p.id} contribution={p} panelId={panelId(p.id)} tabId={tablistId(p.id)} />)
          : null}
      </div>
    </div>
  );
}

function PanelHostPanel({
  contribution,
  panelId,
  tabId,
}: {
  contribution: PanelContribution;
  panelId: string;
  tabId: string;
}): ReactNode {
  const Component = usePanelComponent(contribution.component);
  if (!Component) {
    return <div className="ff-panel-host__placeholder">面板组件未注册: {contribution.component}</div>;
  }
  return (
    <div id={panelId} role="tabpanel" aria-labelledby={tabId} className="ff-panel-host__panel">
      <Component />
    </div>
  );
}

function AccordionPanel({
  contribution,
  expanded,
  onSelect,
}: {
  contribution: PanelContribution;
  expanded: boolean;
  onSelect(id: string): void;
}): ReactNode {
  const Component = usePanelComponent(contribution.component);
  return (
    <Panel
      title={contribution.title}
      icon={iconOf(contribution.icon)}
      collapsible
      defaultCollapsed={!expanded}
      onCollapsedChange={(collapsed) => {
        if (!collapsed) onSelect(contribution.id);
      }}
    >
      {Component ? (
        <Component />
      ) : (
        <div className="ff-panel-host__placeholder">面板组件未注册: {contribution.component}</div>
      )}
    </Panel>
  );
}
