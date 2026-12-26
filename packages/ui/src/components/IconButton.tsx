/** 图标按钮：必须提供 aria-label（label），保证屏幕键盘与触屏可用。 */
import type { ButtonHTMLAttributes } from 'react';
import { cx } from '../design/cx';
import { Icon, type IconName } from './Icon';

export type IconButtonVariant = 'ghost' | 'solid' | 'danger';
export type IconButtonSize = 'sm' | 'md' | 'lg';

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type'> {
  icon: IconName;
  /** 无障碍名称（必需） */
  label: string;
  variant?: IconButtonVariant;
  size?: IconButtonSize;
  type?: 'button' | 'submit' | 'reset';
}

export function IconButton({
  icon,
  label,
  variant = 'ghost',
  size = 'md',
  type = 'button',
  className,
  ...rest
}: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      className={cx(
        'ff-icon-button',
        variant !== 'ghost' && `ff-icon-button--${variant}`,
        size !== 'md' && `ff-icon-button--${size}`,
        className,
      )}
      {...rest}
    >
      <Icon name={icon} size={size === 'sm' ? 14 : size === 'lg' ? 20 : 16} />
    </button>
  );
}
