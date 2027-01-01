/**
 * 侧边 dock：按 placement 渲染 PanelHost（竖排标签 + 单激活内容），
 * 面板可见性走 useUiStore.openPanels（默认展开表见 use-panel-contributions），
 * 开合经 View Transition；空 dock 显示占位。
 * 面板开合入口为顶部的「面板」下拉（原左侧图标导轨条已移除，界面更简洁）。
 */
import { useState } from 'react';
import { useUiStore } from '@failfish-studio/editor';
import { cx, EmptyState, Icon, Menu, PanelHost } from '@failfish-studio/ui';
import {
  isPanelOpen,
  setPanelOpen,
  usePanelContributions,
  useSeededOpenPanels,
} from './use-panel-contributions';

export interface DockPanelProps {
  placement: 'left' | 'right';
  /** 空态标题（如「左侧面板」） */
  label: string;
}

export function DockPanel({ placement, label }: DockPanelProps) {
  const all = usePanelContributions();
  const panels = all.filter((p) => p.placement === placement);
  const openPanels = useUiStore((s) => s.openPanels);
  const [activePanel, setActivePanel] = useState<string | undefined>(undefined);
  useSeededOpenPanels(panels);

  const visible = panels.filter((p) => isPanelOpen(p.id, openPanels));
  const menuItems = panels.map((p) => ({
    id: p.id,
    label: `${isPanelOpen(p.id, openPanels) ? '收起' : '展开'} · ${p.title}`,
    icon: isPanelOpen(p.id, openPanels) ? ('eye' as const) : ('eyeOff' as const),
  }));

  return (
    <div className={cx('ff-dock', `ff-dock--${placement}`, visible.length === 0 && 'ff-dock--empty')}>
      <div className="ff-dock__head">
        <Menu
          align={placement === 'left' ? 'start' : 'end'}
          trigger={
            <>
              <Icon name="layers" size={14} />
              <span>面板</span>
            </>
          }
          label={`${label}：打开或收起面板`}
          items={menuItems.length > 0 ? menuItems : [{ id: '__none', label: '（暂无面板贡献）', disabled: true }]}
          onSelect={(id) => {
            if (id === '__none') return;
            const panel = panels.find((p) => p.id === id);
            if (panel) setPanelOpen(id, !isPanelOpen(id, useUiStore.getState().openPanels));
          }}
        />
      </div>
      <div className="ff-dock__content">
        {visible.length > 0 ? (
          <PanelHost panels={visible} placement={placement} state={{ activePanel }} onSelect={setActivePanel} />
        ) : (
          <EmptyState
            icon="grid"
            title={`${label}暂无展开的面板`}
            description="通过顶部的「面板」菜单展开调色板、场景树、舞台或检查器。"
          />
        )}
      </div>
    </div>
  );
}
