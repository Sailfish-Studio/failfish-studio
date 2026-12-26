/**
 * 复选框：视觉盒子 + 隐藏的原生 input（键盘 / 状态语义免费）。
 * 支持 indeterminate（半选）展示态。
 */
import type { ReactNode } from 'react';
import { useEffect, useId, useRef } from 'react';
import { cx } from '../design/cx';
import { Icon } from './Icon';

export interface CheckboxProps {
  checked: boolean;
  onChange(checked: boolean): void;
  label: ReactNode;
  disabled?: boolean;
  indeterminate?: boolean;
  className?: string;
}

export function Checkbox({ checked, onChange, label, disabled, indeterminate, className }: CheckboxProps) {
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (inputRef.current) inputRef.current.indeterminate = indeterminate === true && !checked;
  }, [indeterminate, checked]);
  return (
    <label
      className={cx(
        'ff-checkbox',
        checked && 'ff-checkbox--checked',
        indeterminate && !checked && 'ff-checkbox--indeterminate',
        disabled && 'ff-checkbox--disabled',
        className,
      )}
    >
      <input
        ref={inputRef}
        id={id}
        type="checkbox"
        className="ff-checkbox__input"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.currentTarget.checked)}
      />
      <span className="ff-checkbox__box" aria-hidden="true">
        {indeterminate && !checked ? (
          <span style={{ width: 8, height: 2, borderRadius: 2, background: 'var(--ff-on-accent-strong)' }} />
        ) : (
          <Icon className="ff-checkbox__check" name="check" size={12} />
        )}
      </span>
      <span>{label}</span>
    </label>
  );
}
