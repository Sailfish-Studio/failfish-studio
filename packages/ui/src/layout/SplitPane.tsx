/**
 * 双栏拖拽分隔：pointer events（setPointerCapture，触屏可用）、双击重置、
 * 键盘方向键微调（role=separator）、minSize 钳制；onResize 回调用于持久化。
 */
import type { CSSProperties, ReactNode } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { cx } from '../design/cx';

export interface SplitPaneProps {
  first: ReactNode;
  second: ReactNode;
  orientation?: 'horizontal' | 'vertical';
  /** 初始比例 0..1（first 占比），双击重置目标，默认 0.5 */
  initialRatio?: number;
  /** 每栏最小尺寸（px）；单值 = 两栏同限，数组 [first, second] */
  minSize?: number | readonly [number, number];
  /** 受控比例（0..1）；缺省内部状态 */
  ratio?: number;
  /** 拖拽/键盘调整后的比例（持久化回调） */
  onResize?(ratio: number): void;
  className?: string;
  /** 分隔条无障碍名称 */
  label?: string;
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

export function SplitPane({
  first,
  second,
  orientation = 'horizontal',
  initialRatio = 0.5,
  minSize,
  ratio,
  onResize,
  className,
  label,
}: SplitPaneProps) {
  const [internalRatio, setInternalRatio] = useState(clamp01(initialRatio));
  const current = clamp01(ratio ?? internalRatio);
  const [dragging, setDragging] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const mins: readonly [number, number] =
    typeof minSize === 'object' && minSize !== null ? minSize : typeof minSize === 'number' ? [minSize, minSize] : [0, 0];

  const commit = useCallback(
    (next: number): void => {
      setInternalRatio(next);
      onResize?.(next);
    },
    [onResize],
  );

  const clampByMins = useCallback(
    (value: number): number => {
      const root = rootRef.current;
      if (!root) return clamp01(value);
      const rect = root.getBoundingClientRect();
      const total = (orientation === 'horizontal' ? rect.width : rect.height) - 6;
      if (total <= 0) return clamp01(value);
      const low = mins[0] > 0 ? mins[0] / total : 0;
      const high = mins[1] > 0 ? 1 - mins[1] / total : 1;
      if (high < low) return clamp01(value);
      return Math.min(high, Math.max(low, clamp01(value)));
    },
    [orientation, mins],
  );

  // 拖拽（pointer events）
  const onDividerPointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (ratio !== undefined) return; // 完全受控时拖拽交给 onResize 外部同步
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
  };
  const onDividerPointerMove = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (!dragging || ratio !== undefined) return;
    const root = rootRef.current;
    if (!root) return;
    const rect = root.getBoundingClientRect();
    const pos = orientation === 'horizontal' ? e.clientX - rect.left : e.clientY - rect.top;
    const total = (orientation === 'horizontal' ? rect.width : rect.height) - 6;
    if (total <= 0) return;
    commit(clampByMins((pos - 3) / total));
  };
  const endDrag = (): void => {
    setDragging(false);
  };

  // 键盘微调
  const nudge = (delta: number): void => {
    commit(clampByMins(current + delta));
  };
  const onDividerKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    const forward = orientation === 'horizontal' ? 'ArrowRight' : 'ArrowDown';
    const back = orientation === 'horizontal' ? 'ArrowLeft' : 'ArrowUp';
    switch (e.key) {
      case forward:
        e.preventDefault();
        nudge(0.02);
        break;
      case back:
        e.preventDefault();
        nudge(-0.02);
        break;
      case 'Home':
        e.preventDefault();
        commit(clampByMins(0));
        break;
      case 'End':
        e.preventDefault();
        commit(clampByMins(1));
        break;
      default:
        break;
    }
  };

  useEffect(() => {
    if (!dragging) return;
    document.body.style.userSelect = 'none';
    return () => {
      document.body.style.userSelect = '';
    };
  }, [dragging]);

  const firstStyle: CSSProperties = {
    flexGrow: Math.round(current * 1000),
    flexShrink: 1,
    flexBasis: 0,
  };
  const secondStyle: CSSProperties = {
    flexGrow: Math.round((1 - current) * 1000),
    flexShrink: 1,
    flexBasis: 0,
  };

  return (
    <div ref={rootRef} className={cx('ff-split', orientation === 'vertical' && 'ff-split--vertical', className)}>
      <div className="ff-split__pane" style={firstStyle}>
        {first}
      </div>
      <div
        role="separator"
        aria-orientation={orientation}
        aria-label={label ?? '调整分栏'}
        aria-valuenow={Math.round(current * 100)}
        aria-valuemin={0}
        aria-valuemax={100}
        tabIndex={0}
        className={cx('ff-split__divider', dragging && 'ff-split__divider--active')}
        onPointerDown={onDividerPointerDown}
        onPointerMove={onDividerPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
        onKeyDown={onDividerKeyDown}
        onDoubleClick={() => commit(clampByMins(clamp01(initialRatio)))}
      >
        <span className="ff-split__grip" aria-hidden="true" />
      </div>
      <div className="ff-split__pane" style={secondStyle}>
        {second}
      </div>
    </div>
  );
}
