/**
 * 工具提示：hover / focus 显示（延迟 300ms），触屏长按 500ms 显示；
 * Esc 关闭；纯视觉层（pointer-events: none），气泡淡入在降级时瞬时。
 */
import type { CSSProperties, ReactNode } from 'react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { cx } from '../design/cx';

export type TooltipPlacement = 'top' | 'bottom' | 'left' | 'right';

export interface TooltipProps {
  content: ReactNode;
  placement?: TooltipPlacement;
  /** 显示延迟（ms），默认 300 */
  delay?: number;
  /** 触屏长按延迟（ms），默认 500 */
  longPressDelay?: number;
  children?: ReactNode;
  className?: string;
}

export function Tooltip({
  content,
  placement = 'top',
  delay = 300,
  longPressDelay = 500,
  children,
  className,
}: TooltipProps) {
  const [visible, setVisible] = useState(false);
  const timerRef = useRef<number>(0);
  const id = useId();
  const clear = useCallback((): void => {
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = 0;
    }
  }, []);
  const showLater = useCallback(
    (ms: number): void => {
      clear();
      timerRef.current = window.setTimeout(() => setVisible(true), ms);
    },
    [clear],
  );
  const hide = useCallback((): void => {
    clear();
    setVisible(false);
  }, [clear]);
  useEffect(() => clear, [clear]);

  const style: CSSProperties = { display: 'inline-flex' };
  return (
    <span
      className={cx('ff-tooltip-host', className)}
      style={style}
      onMouseEnter={() => showLater(delay)}
      onMouseLeave={hide}
      onFocus={() => showLater(delay)}
      onBlur={hide}
      onTouchStart={() => showLater(longPressDelay)}
      onTouchEnd={hide}
      onTouchCancel={hide}
      onTouchMove={hide}
      onKeyDown={(e) => {
        if (e.key === 'Escape') hide();
      }}
      aria-describedby={visible ? id : undefined}
    >
      {children}
      <span
        id={id}
        role="tooltip"
        className={cx('ff-tooltip', `ff-tooltip--${placement}`, visible && 'ff-tooltip--visible')}
      >
        {content}
      </span>
    </span>
  );
}
