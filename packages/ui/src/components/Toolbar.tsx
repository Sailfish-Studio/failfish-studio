/** 横排工具栏容器 + 分隔符（role=toolbar）。 */
import type { HTMLAttributes, ReactNode } from 'react';
import { cx } from '../design/cx';

export interface ToolbarProps extends HTMLAttributes<HTMLDivElement> {
  children?: ReactNode;
}

export function Toolbar({ children, className, ...rest }: ToolbarProps) {
  return (
    <div role="toolbar" aria-orientation="horizontal" className={cx('ff-toolbar', className)} {...rest}>
      {children}
    </div>
  );
}

export function ToolbarSeparator() {
  return <div role="separator" aria-orientation="vertical" className="ff-toolbar__sep" />;
}
