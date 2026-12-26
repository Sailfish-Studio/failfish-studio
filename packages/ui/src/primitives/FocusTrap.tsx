/**
 * 焦点圈禁：Tab / Shift+Tab 在容器内循环，焦点外溢时拉回。
 * 不夺取初始焦点（由调用方如 Dialog 决定）。
 */
import type { HTMLAttributes, ReactNode } from 'react';
import { useRef } from 'react';

export const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

export function queryFocusable(root: ParentNode): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)].filter((el) => {
    if (el.hasAttribute('disabled')) return false;
    return el.offsetParent !== null || el === document.activeElement;
  });
}

export interface FocusTrapProps extends HTMLAttributes<HTMLDivElement> {
  children?: ReactNode;
}

export function FocusTrap({ children, onKeyDown, ...rest }: FocusTrapProps) {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div
      ref={ref}
      onKeyDown={(e) => {
        onKeyDown?.(e);
        if (e.key !== 'Tab') return;
        const container = ref.current;
        if (!container) return;
        const items = queryFocusable(container);
        if (items.length === 0) {
          e.preventDefault();
          return;
        }
        const first = items[0];
        const last = items[items.length - 1];
        const active = document.activeElement;
        const inside = active instanceof Node && container.contains(active);
        if (e.shiftKey) {
          if (!inside || active === first) {
            e.preventDefault();
            last.focus();
          }
        } else if (!inside || active === last) {
          e.preventDefault();
          first.focus();
        }
      }}
      {...rest}
    >
      {children}
    </div>
  );
}
