/**
 * 定高行虚拟列表：滚动窗口切片渲染 + 上下 spacer（上下文高度撑起），
 * overscan 预渲染；提供可选键盘选择（↑↓，listbox 语义）。
 */
import type { ReactNode } from 'react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { cx } from '../design/cx';

export interface VirtualListProps<T> {
  items: readonly T[];
  /** 行高（px，定值） */
  rowHeight: number;
  renderRow(item: T, index: number): ReactNode;
  overscan?: number;
  className?: string;
  /** 键盘 ↑↓ / Home / End 选择；提供 onSelectedIndexChange 时启用 listbox 语义 */
  selectedIndex?: number;
  onSelectedIndexChange?(index: number): void;
  ariaLabel?: string;
}

export function VirtualList<T>({
  items,
  rowHeight,
  renderRow,
  overscan = 4,
  className,
  selectedIndex,
  onSelectedIndexChange,
  ariaLabel,
}: VirtualListProps<T>) {
  const listId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(320);
  const selectable = typeof onSelectedIndexChange === 'function' && typeof selectedIndex === 'number';

  const measure = useCallback((): void => {
    const el = containerRef.current;
    if (el) setViewportHeight(el.clientHeight);
  }, []);
  useEffect(() => {
    measure();
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure]);

  const total = items.length * rowHeight;
  const first = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan);
  const lastExclusive = Math.min(items.length, Math.ceil((scrollTop + viewportHeight) / rowHeight) + overscan);
  const windowStyle = { transform: `translateY(${first * rowHeight}px)` };

  // 选中行滚动到可视区
  useEffect(() => {
    if (selectedIndex === undefined || !containerRef.current) return;
    const el = containerRef.current;
    const top = selectedIndex * rowHeight;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + rowHeight > el.scrollTop + el.clientHeight) el.scrollTop = top + rowHeight - el.clientHeight;
  }, [selectedIndex, rowHeight]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (selectedIndex === undefined || !onSelectedIndexChange) return;
    let next: number | null = null;
    switch (e.key) {
      case 'ArrowDown':
        next = Math.min(items.length - 1, selectedIndex + 1);
        break;
      case 'ArrowUp':
        next = Math.max(0, selectedIndex - 1);
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = Math.max(0, items.length - 1);
        break;
      default:
        break;
    }
    if (next !== null) {
      e.preventDefault();
      onSelectedIndexChange(next);
    }
  };

  return (
    <div
      ref={containerRef}
      id={listId}
      className={cx('ff-virtual-list', className)}
      role={selectable ? 'listbox' : 'list'}
      aria-label={ariaLabel ?? (selectable ? '列表' : undefined)}
      aria-activedescendant={selectable && selectedIndex !== undefined ? `${listId}-row-${selectedIndex}` : undefined}
      tabIndex={0}
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      onKeyDown={onKeyDown}
    >
      <div className="ff-virtual-list__inner" style={{ height: total }}>
        <div className="ff-virtual-list__window" style={windowStyle}>
          {items.slice(first, lastExclusive).map((item, i) => {
            const index = first + i;
            const selected = selectable && index === selectedIndex;
            return (
              <div
                key={index}
                id={`${listId}-row-${index}`}
                role={selectable ? 'option' : 'listitem'}
                aria-selected={selectable ? selected : undefined}
                className={cx('ff-virtual-list__row', selected && 'ff-virtual-list__row--selected')}
                style={{ height: rowHeight }}
              >
                {renderRow(item, index)}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
