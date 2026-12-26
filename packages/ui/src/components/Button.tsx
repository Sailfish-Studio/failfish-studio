/**
 * 按钮。type 默认 button（避免误提交表单）；loading 时禁用并显示 spinner；
 * 触屏（pointer: coarse）下 CSS 将最小高度提到 44px。
 */
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cx } from '../design/cx';
import { Spinner } from './Spinner';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  /** 默认 button；显式传入可覆盖（submit/reset） */
  type?: 'button' | 'submit' | 'reset';
  children?: ReactNode;
}

export function Button({
  variant = 'secondary',
  size = 'md',
  loading = false,
  type = 'button',
  disabled,
  className,
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cx(
        'ff-button',
        `ff-button--${variant}`,
        size !== 'md' && `ff-button--${size}`,
        loading && 'ff-button--loading',
        className,
      )}
      {...rest}
    >
      {loading ? (
        <Spinner size="sm" label="" className="ff-button__spinner" />
      ) : null}
      <span className="ff-button__content">{children}</span>
    </button>
  );
}
