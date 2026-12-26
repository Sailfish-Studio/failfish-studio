import type { ReactNode } from 'react';
import { cx } from '../design/cx';

export type BadgeVariant = 'neutral' | 'accent' | 'success' | 'warning' | 'danger';

export interface BadgeProps {
  variant?: BadgeVariant;
  children?: ReactNode;
  className?: string;
  title?: string;
}

export function Badge({ variant = 'neutral', children, className, title }: BadgeProps) {
  return (
    <span
      className={cx('ff-badge', variant !== 'neutral' && `ff-badge--${variant}`, className)}
      title={title}
    >
      {children}
    </span>
  );
}
