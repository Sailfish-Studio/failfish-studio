import type { ReactNode } from 'react';
import { cx } from '../design/cx';
import { Icon, type IconName } from './Icon';

export interface EmptyStateProps {
  icon?: IconName;
  title: ReactNode;
  description?: ReactNode;
  /** 操作区（如 Button） */
  action?: ReactNode;
  children?: ReactNode;
  className?: string;
}

export function EmptyState({ icon, title, description, action, children, className }: EmptyStateProps) {
  return (
    <div className={cx('ff-empty-state', className)}>
      {icon ? <Icon className="ff-empty-state__icon" name={icon} size={40} /> : null}
      <div className="ff-empty-state__title">{title}</div>
      {description ? <div className="ff-empty-state__desc">{description}</div> : null}
      {action ? <div className="ff-empty-state__action">{action}</div> : null}
      {children}
    </div>
  );
}
