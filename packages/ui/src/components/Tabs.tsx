/**
 * 受控标签页：键盘 ←→ 切换（Home/End 支持），roving tabindex，
 * tab/tabpanel 语义齐全；面板内容经 renderPanel 或 children。
 */
import type { ReactNode } from 'react';
import { useId } from 'react';
import { cx } from '../design/cx';
import { Icon, type IconName } from './Icon';

export interface TabItem {
  id: string;
  label: ReactNode;
  icon?: IconName;
  disabled?: boolean;
}

export interface TabsProps {
  tabs: readonly TabItem[];
  activeId: string;
  onChange(id: string): void;
  /** 激活面板内容；缺省时渲染 children */
  renderPanel?: (id: string) => ReactNode;
  children?: ReactNode;
  className?: string;
}

export function Tabs({ tabs, activeId, onChange, renderPanel, children, className }: TabsProps) {
  const baseId = useId();
  const activeIndex = Math.max(
    0,
    tabs.findIndex((t) => t.id === activeId),
  );
  const focus = (index: number): void => {
    const el = document.getElementById(`${baseId}-tab-${tabs[index].id}`);
    el?.focus();
  };
  const move = (delta: number): void => {
    let next = activeIndex;
    for (let i = 0; i < tabs.length; i++) {
      next = (next + delta + tabs.length) % tabs.length;
      if (!tabs[next].disabled) {
        onChange(tabs[next].id);
        focus(next);
        return;
      }
    }
  };
  return (
    <div className={cx('ff-tabs', className)}>
      <div
        role="tablist"
        aria-orientation="horizontal"
        className="ff-tabs__list"
        onKeyDown={(e) => {
          switch (e.key) {
            case 'ArrowLeft':
              e.preventDefault();
              move(-1);
              break;
            case 'ArrowRight':
              e.preventDefault();
              move(1);
              break;
            case 'Home': {
              e.preventDefault();
              const first = tabs.findIndex((t) => !t.disabled);
              if (first >= 0) {
                onChange(tabs[first].id);
                focus(first);
              }
              break;
            }
            case 'End': {
              e.preventDefault();
              for (let i = tabs.length - 1; i >= 0; i--) {
                if (!tabs[i].disabled) {
                  onChange(tabs[i].id);
                  focus(i);
                  break;
                }
              }
              break;
            }
            default:
              break;
          }
        }}
      >
        {tabs.map((tab, index) => {
          const active = tab.id === activeId;
          return (
            <button
              key={tab.id}
              id={`${baseId}-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={`${baseId}-panel-${tab.id}`}
              tabIndex={active ? 0 : -1}
              disabled={tab.disabled}
              className={cx('ff-tab', active && 'ff-tab--active')}
              onClick={() => onChange(tab.id)}
              onFocus={() => {
                // 焦点跟随（roving tabindex）：未激活 tab 获得焦点时顺带预览式切换
                if (!active && !tab.disabled && index !== activeIndex) onChange(tab.id);
              }}
            >
              {tab.icon ? <Icon name={tab.icon} size={14} /> : null}
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>
      <div
        id={`${baseId}-panel-${activeId}`}
        role="tabpanel"
        aria-labelledby={`${baseId}-tab-${activeId}`}
        className="ff-tabs__panel"
        tabIndex={0}
      >
        {renderPanel ? renderPanel(activeId) : children}
      </div>
    </div>
  );
}
