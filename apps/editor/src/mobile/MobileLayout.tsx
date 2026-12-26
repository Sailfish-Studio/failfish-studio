/**
 * 移动布局（触屏优先）：
 * - 竖屏：舞台优先占上方大部分 + 底部可折叠抽屉（Tabs：积木/场景/检查器/调试/历史）；
 * - 横屏：双栏紧凑（舞台 | 面板页签）；
 * - 面板内容经注册表贡献解析（面板未注册时显示占位，不崩溃）；
 * - 抽屉/面板进出经 View Transition；触控目标全部 ≥44px（CSS 保证）。
 */
import { useEffect, useState } from 'react';
import type { PanelContribution } from '@failfish-studio/core';
import { cx, EmptyState, Icon, Tabs, usePanelComponent } from '@failfish-studio/ui';
import { withViewTransition } from '@failfish-studio/ui';
import { usePanelContributions } from '../layout/use-panel-contributions';

interface MobileTabDef {
  id: string;
  label: string;
  icon: 'grid' | 'layers' | 'gear' | 'terminal' | 'undo';
  /** 候选面板贡献 id（并行开发中的面板按序探测第一个可用的） */
  candidates: readonly string[];
}

const MOBILE_TABS: readonly MobileTabDef[] = [
  { id: 'blocks', label: '积木', icon: 'grid', candidates: ['edit.workspace', 'edit.palette'] },
  { id: 'scene', label: '场景', icon: 'layers', candidates: ['edit.scene-tree'] },
  { id: 'inspector', label: '检查器', icon: 'gear', candidates: ['edit.inspector'] },
  { id: 'debugger', label: '调试', icon: 'terminal', candidates: ['edit.debugger'] },
  { id: 'history', label: '历史', icon: 'undo', candidates: ['pm.history'] },
];

const STAGE_CANDIDATES: readonly string[] = ['edit.stage', 'edit.workspace'];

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

function useOrientation(): 'portrait' | 'landscape' {
  const [orientation, setOrientation] = useState<'portrait' | 'landscape'>(() =>
    typeof window !== 'undefined' && window.matchMedia('(orientation: portrait)').matches ? 'portrait' : 'landscape',
  );
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(orientation: portrait)');
    const onChange = (): void => setOrientation(mq.matches ? 'portrait' : 'landscape');
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return orientation;
}

export function MobileLayout() {
  const panels = usePanelContributions();
  const orientation = useOrientation();
  const [tabId, setTabId] = useState<string>(MOBILE_TABS[0].id);
  const [drawerOpen, setDrawerOpen] = useState(true);

  const stagePanel = pickPanel(panels, STAGE_CANDIDATES);
  const tabs = MOBILE_TABS.map((t) => ({
    id: t.id,
    label: t.label,
    icon: t.icon,
  }));
  const activeTab = MOBILE_TABS.find((t) => t.id === tabId) ?? MOBILE_TABS[0];
  const activePanel = pickPanel(panels, activeTab.candidates);

  const toggleDrawer = (): void => {
    withViewTransition('ff-panel', () => setDrawerOpen((open) => !open));
  };

  const stage = (
    <div className="ff-mobile__stage">
      <PanelView contribution={stagePanel} />
    </div>
  );

  const drawer = (
    <div className={cx('ff-mobile__drawer', drawerOpen && 'ff-mobile__drawer--open')}>
      <button type="button" className="ff-mobile__drawer-toggle" aria-expanded={drawerOpen} onClick={toggleDrawer}>
        <Icon name={drawerOpen ? 'chevronDown' : 'chevronRight'} size={14} />
        <span>{drawerOpen ? '收起面板' : '展开面板'}</span>
      </button>
      {drawerOpen ? (
        <Tabs
          className="ff-mobile__tabs"
          tabs={tabs}
          activeId={tabId}
          onChange={setTabId}
          renderPanel={() => (
            <div className="ff-mobile__panel">
              <PanelView contribution={activePanel} />
            </div>
          )}
        />
      ) : null}
    </div>
  );

  if (orientation === 'landscape') {
    // 横屏：双栏紧凑（舞台 | 面板页签）
    return (
      <div className="ff-mobile ff-mobile--landscape">
        {stage}
        <div className="ff-mobile__side">{drawer}</div>
      </div>
    );
  }

  // 竖屏：舞台优先 + 底部抽屉
  return (
    <div className="ff-mobile ff-mobile--portrait">
      {stage}
      {drawer}
    </div>
  );
}
