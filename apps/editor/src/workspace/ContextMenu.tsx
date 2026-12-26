/**
 * 工作区右键菜单：fixed 定位 + portal；键盘 ↑↓ / Enter / Esc 可达；
 * 点击外部 / Esc 关闭。菜单项语义与 ui 的 MenuItemSpec 对齐（含 danger）。
 */
import { Icon, type IconName } from '@failfish-studio/ui';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';

export interface CtxMenuItem {
  readonly id: string;
  readonly label: string;
  readonly icon?: IconName;
  readonly danger?: boolean;
  readonly disabled?: boolean;
}

export interface ContextMenuState {
  readonly x: number;
  readonly y: number;
  readonly items: readonly CtxMenuItem[];
  onSelect(id: string): void;
}

export function ContextMenu({ state, onClose }: { state: ContextMenuState; onClose(): void }): ReactNode {
  const ref = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState({ x: state.x, y: state.y });
  const [focusIndex, setFocusIndex] = useState(0);
  const enabled = state.items.filter((i) => !i.disabled);

  useLayoutEffect(() => {
    setPos({ x: state.x, y: state.y });
    const el = ref.current;
    if (el === null) return;
    const rect = el.getBoundingClientRect();
    let x = state.x;
    let y = state.y;
    if (x + rect.width > window.innerWidth - 8) x = Math.max(8, window.innerWidth - rect.width - 8);
    if (y + rect.height > window.innerHeight - 8) y = Math.max(8, window.innerHeight - rect.height - 8);
    setPos({ x, y });
  }, [state.x, state.y, state.items]);

  useEffect(() => {
    const onDown = (e: PointerEvent): void => {
      if (ref.current !== null && e.target instanceof Node && !ref.current.contains(e.target)) onClose();
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setFocusIndex((i) => (i + 1) % Math.max(1, enabled.length));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setFocusIndex((i) => (i - 1 + enabled.length) % Math.max(1, enabled.length));
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        const item = enabled[focusIndex];
        if (item !== undefined) {
          onClose();
          state.onSelect(item.id);
        }
      }
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [enabled, focusIndex, onClose, state]);

  return createPortal(
    <div className="ff-ws-ctx" ref={ref} role="menu" style={{ left: pos.x, top: pos.y }}>
      {state.items.map((item, index) => (
        <button
          key={item.id}
          type="button"
          role="menuitem"
          className={`ff-ws-ctx__item${item.danger === true ? ' ff-ws-ctx__item--danger' : ''}`}
          disabled={item.disabled}
          autoFocus={index === focusIndex}
          onClick={() => {
            if (item.disabled) return;
            onClose();
            state.onSelect(item.id);
          }}
        >
          {item.icon !== undefined ? <Icon name={item.icon} size={14} /> : null}
          <span>{item.label}</span>
        </button>
      ))}
    </div>,
    document.body,
  );
}
