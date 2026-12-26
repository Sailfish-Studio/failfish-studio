/**
 * 模态对话框：portal 到 body、FocusTrap 圈禁、Esc / 遮罩点击关闭、
 * 打开聚焦首个可聚焦项、关闭还原焦点、锁定背景滚动；
 * 进出（快照新旧状态）经 withViewTransition('ff-dialog') 做视图过渡，降级时瞬时切换。
 */
import type { ReactNode } from 'react';
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { cx } from '../design/cx';
import { withViewTransition } from '../design/motion';
import { IconButton } from './IconButton';
import { queryFocusable } from '../primitives/FocusTrap';

export interface DialogProps {
  open: boolean;
  onClose(): void;
  title?: ReactNode;
  /** 内容宽度（px 数值或 CSS 长度） */
  width?: number | string;
  /** 遮罩点击关闭，默认 true */
  closeOnOverlay?: boolean;
  children?: ReactNode;
  /** 内容区额外 class；对话框主体追加在 ff-dialog 上 */
  className?: string;
  /** 隐藏右上角关闭按钮 */
  hideCloseButton?: boolean;
}

export function Dialog({
  open,
  onClose,
  title,
  width,
  closeOnOverlay = true,
  children,
  className,
  hideCloseButton = false,
}: DialogProps) {
  const [shown, setShown] = useState(open);
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const mountedRef = useRef(false);

  // 打开/关闭经由 View Transition 快照；首次挂载直接对齐不触发过渡
  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      return;
    }
    if (open === shown) return;
    withViewTransition('ff-dialog', () => {
      flushSync(() => setShown(open));
    });
  }, [open, shown]);

  // 焦点管理 / 滚动锁 / Esc
  useEffect(() => {
    if (!shown) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const container = dialogRef.current;
    if (container) {
      const focusables = queryFocusable(container);
      (focusables[0] ?? container).focus();
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', onKey);
      previousFocus?.focus();
    };
  }, [shown, onClose]);

  if (!shown) return null;

  return createPortal(
    <div
      className="ff-dialog-overlay"
      onMouseDown={(e) => {
        if (closeOnOverlay && e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        tabIndex={-1}
        className={cx('ff-dialog', className)}
        style={width !== undefined ? { width: typeof width === 'number' ? `${width}px` : width } : undefined}
      >
        <div className="ff-dialog__head">
          <h2 id={titleId} className="ff-dialog__title">
            {title}
          </h2>
          {!hideCloseButton ? (
            <IconButton className="ff-dialog__close" icon="close" label="关闭" onClick={onClose} />
          ) : null}
        </div>
        <div className="ff-dialog__body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
