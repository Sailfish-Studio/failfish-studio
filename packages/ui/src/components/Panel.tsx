/**
 * 面板：标题栏（图标/标题/actions 插槽/折叠/关闭）+ 内容区。
 * 折叠可选受控；折叠时内容区不卸载（保留子树状态），仅隐藏。
 */
import type { ReactNode } from 'react';
import { useId, useState } from 'react';
import { cx } from '../design/cx';
import { Icon, type IconName } from './Icon';
import { IconButton } from './IconButton';

export interface PanelProps {
  title: ReactNode;
  icon?: IconName;
  collapsible?: boolean;
  defaultCollapsed?: boolean;
  /** 受控折叠态 */
  collapsed?: boolean;
  onCollapsedChange?(collapsed: boolean): void;
  onClose?(): void;
  /** 标题栏右侧动作插槽 */
  actions?: ReactNode;
  children?: ReactNode;
  className?: string;
}

export function Panel({
  title,
  icon,
  collapsible = false,
  defaultCollapsed = false,
  collapsed,
  onCollapsedChange,
  onClose,
  actions,
  children,
  className,
}: PanelProps) {
  const [internalCollapsed, setInternalCollapsed] = useState(defaultCollapsed);
  const isCollapsed = collapsed ?? internalCollapsed;
  const bodyId = useId();
  const setCollapsed = (next: boolean): void => {
    if (collapsed === undefined) setInternalCollapsed(next);
    onCollapsedChange?.(next);
  };
  return (
    <section className={cx('ff-panel', isCollapsed && 'ff-panel--collapsed', className)}>
      <header className="ff-panel__head">
        {icon ? <Icon name={icon} size={15} /> : null}
        <h3 className="ff-panel__title" title={typeof title === 'string' ? title : undefined}>
          {title}
        </h3>
        {actions ? <div className="ff-panel__actions">{actions}</div> : null}
        {collapsible ? (
          <IconButton
            className="ff-panel__head-btn"
            icon={isCollapsed ? 'chevronRight' : 'chevronDown'}
            label={isCollapsed ? `展开「${typeof title === 'string' ? title : '面板'}」` : `折叠「${typeof title === 'string' ? title : '面板'}」`}
            size="sm"
            aria-expanded={!isCollapsed}
            aria-controls={bodyId}
            onClick={() => setCollapsed(!isCollapsed)}
          />
        ) : null}
        {onClose ? (
          <IconButton
            className="ff-panel__head-btn ff-panel__close"
            icon="close"
            label="关闭面板"
            size="sm"
            onClick={onClose}
          />
        ) : null}
      </header>
      <div
        id={bodyId}
        className={cx('ff-panel__body', isCollapsed && 'ff-panel__body--collapsed')}
      >
        {children}
      </div>
    </section>
  );
}
