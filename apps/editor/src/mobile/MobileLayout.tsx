/**
 * 移动布局（触屏优先）：底部 tab 导航，单面板全屏切换
 * （舞台 / 积木 / 场景 / 检查器 / 调试 / 历史），不再复刻桌面分栏。
 * - 面板内容经注册表贡献解析（面板未注册时显示占位，不崩溃）；
 * - 候选 id 按序探测第一个可用面板（并行开发中的面板安全降级）；
 * - 切换经 View Transition；触控目标全部 ≥44px（CSS 保证）。
 */
import { useState } from 'react';
import type { PanelContribution } from '@failfish-studio/core';
import { cx, EmptyState, Icon, usePanelComponent, withViewTransition } from '@failfish-studio/ui';
import { usePanelContributions } from '../layout/use-panel-contributions';

interface MobileTabDef {
  id: string;
  label: string;
  icon: 'flag' | 'cube' | 'layers' | 'gear' | 'terminal' | 'undo';
  /** 候选面板贡献 id（并行开发中的面板按序探测第一个可用的） */
  candidates: readonly string[];
}

const MOBILE_TABS: readonly MobileTabDef[] = [
  { id: 'stage', label: '舞台', icon: 'flag', candidates: ['edit.stage', 'edit.workspace'] },
  { id: 'blocks', label: '积木', icon: 'cube', candidates: ['edit.workspace', 'edit.palette'] },
  { id: 'scene', label: '场景', icon: 'layers', candidates: ['edit.scene-tree'] },
  { id: 'inspector', label: '检查器', icon: 'gear', candidates: ['edit.inspector'] },
  { id: 'debugger', label: '调试', icon: 'terminal', candidates: ['edit.debugger'] },
  { id: 'history', label: '历史', icon: 'undo', candidates: ['pm.history'] },
];

/** 渲染单个面板贡献的组件；未注册时占位提示 */
function PanelView({ contribution }: { contribution: PanelContribution | undefined }): React.ReactNode {
  const Component = usePanelComponent(contribution?.component ?? '');
  if (!contribution) {
    return <EmptyState icon="grid" title="面板未注册" description="等待对应面板模块就绪。" />;
  }
  if (!Component) {
    return <EmptyState icon="grid" title={`面板组件未注册：${contribution.title}`} description="等待面板模块加载。" />;
  }
  return <Component />;
}

/** 从贡献列表中按候选 id 顺序取第一个命中的面板 */
function pickPanel(panels: readonly PanelContribution[], candidates: readonly string[]): PanelContribution | undefined {
  for (const id of candidates) {
    const hit = panels.find((p) => p.id === id);
    if (hit) return hit;
  }
  return undefined;
}

export function MobileLayout() {
  const panels = usePanelContributions();
  const [tabId, setTabId] = useState<string>(MOBILE_TABS[0].id);

  const activeTab = MOBILE_TABS.find((t) => t.id === tabId) ?? MOBILE_TABS[0];
  const activePanel = pickPanel(panels, activeTab.candidates);

  return (
    <div className="ff-mobile">
      <div className="ff-mobile__view">
        <PanelView contribution={activePanel} />
      </div>
      <nav className="ff-mobile__nav" aria-label="面板导航">
        {MOBILE_TABS.map((t) => {
          const active = t.id === activeTab.id;
          return (
            <button
              key={t.id}
              type="button"
              className={cx('ff-mobile__nav-btn', active && 'ff-mobile__nav-btn--active')}
              aria-current={active ? 'page' : undefined}
              onClick={() => {
                if (active) return;
                withViewTransition('ff-panel', () => setTabId(t.id));
              }}
            >
              <Icon name={t.icon} size={20} />
              <span>{t.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
