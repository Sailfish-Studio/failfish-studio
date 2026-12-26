/**
 * 菜单：触发器 + 下拉菜单项；键盘 ↑↓ 导航、Enter/Space 选择、Esc 关闭并还原焦点到触发器；
 * 点击外部关闭。open/onOpenChange 提供时为受控，否则内部状态。
 */
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { cx } from '../design/cx';
import { Icon, type IconName } from './Icon';

export interface MenuItemSpec {
  id: string;
  label: ReactNode;
  icon?: IconName;
  danger?: boolean;
  disabled?: boolean;
}

export interface MenuProps {
  /** 触发器内容（渲染进按钮） */
  trigger: ReactNode;
  items: readonly MenuItemSpec[];
  onSelect(id: string): void;
  /** 受控开关 */
  open?: boolean;
  onOpenChange?(open: boolean): void;
  /** 弹层对齐方向，默认 start（左对齐触发器） */
  align?: 'start' | 'end';
  /** 触发按钮的无障碍名称；缺省用 trigger 文本 */
  label?: string;
  className?: string;
}

export function Menu({ trigger, items, onSelect, open, onOpenChange, align = 'start', label, className }: MenuProps) {
  const [internalOpen, setInternalOpen] = useState(false);
  const isOpen = open ?? internalOpen;
  const setOpen = useCallback(
    (next: boolean): void => {
      if (open === undefined) setInternalOpen(next);
      onOpenChange?.(next);
    },
    [open, onOpenChange],
  );
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const enabled = items.filter((item) => !item.disabled);

  // 打开时聚焦第一个可用项；外部点击关闭
  useEffect(() => {
    if (!isOpen) return;
    const first = document.getElementById(`${menuId}-item-${enabled[0]?.id ?? ''}`);
    first?.focus();
    const onPointerDown = (e: PointerEvent): void => {
      if (rootRef.current && e.target instanceof Node && !rootRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, menuId, items]);

  const focusItem = (index: number): void => {
    const item = enabled[index];
    if (item) document.getElementById(`${menuId}-item-${item.id}`)?.focus();
  };

  const handleMenuKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (enabled.length === 0) return;
    const currentId = document.activeElement?.id ?? '';
    const currentIndex = enabled.findIndex((item) => `${menuId}-item-${item.id}` === currentId);
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        focusItem((currentIndex + 1 + enabled.length) % enabled.length);
        break;
      case 'ArrowUp':
        e.preventDefault();
        focusItem((currentIndex - 1 + enabled.length) % enabled.length);
        break;
      case 'Home':
        e.preventDefault();
        focusItem(0);
        break;
      case 'End':
        e.preventDefault();
        focusItem(enabled.length - 1);
        break;
      case 'Escape':
        e.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
        break;
      default:
        break;
    }
  };

  return (
    <div ref={rootRef} className={cx('ff-menu', align === 'end' && 'ff-menu--end', className)}>
      <button
        ref={triggerRef}
        type="button"
        className="ff-menu__trigger ff-icon-button"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-controls={menuId}
        aria-label={label}
        onClick={() => setOpen(!isOpen)}
      >
        {trigger}
      </button>
      {isOpen ? (
        <div
          id={menuId}
          role="menu"
          className="ff-menu__popup"
          onKeyDown={handleMenuKeyDown}
        >
          {items.map((item) => (
            <button
              key={item.id}
              id={`${menuId}-item-${item.id}`}
              type="button"
              role="menuitem"
              tabIndex={-1}
              disabled={item.disabled}
              className={cx('ff-menu__item', item.danger && 'ff-menu__item--danger', item.disabled && 'ff-menu__item--disabled')}
              onClick={() => {
                if (item.disabled) return;
                onSelect(item.id);
                setOpen(false);
                triggerRef.current?.focus();
              }}
            >
              {item.icon ? <Icon name={item.icon} size={14} /> : null}
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
