/**
 * 编辑器壳（三区布局）：TopBar + 桌面三栏（左 dock / 中央工作区 / 右 dock，
 * SplitPane 分隔）或移动布局；移动模式或开启移动辅助时挂载虚拟按键条。
 */
import { useUiStore } from '@failfish-studio/editor';
import { EmptyState, PanelHost, SplitPane } from '@failfish-studio/ui';
import { MobileLayout } from '../mobile/MobileLayout';
import { VirtualKeys } from '../mobile/VirtualKeys';
import { DockPanel } from './DockPanel';
import { TopBar } from './TopBar';
import { usePanelContributions } from './use-panel-contributions';

/** 中央工作区：placement 'center' 的贡献（如 edit.workspace），accordion 折叠面板 */
function CenterArea() {
  const center = usePanelContributions().filter((p) => p.placement === 'center');
  if (center.length === 0) {
    return (
      <EmptyState
        icon="grid"
        title="工作区面板未注册"
        description="等待编辑面板模块（workspace/stage 等）就绪后此处自动填充。"
      />
    );
  }
  return <PanelHost panels={center} placement="center" state={{}} />;
}

function DesktopLayout() {
  return (
    <SplitPane
      className="ff-shell__split"
      initialRatio={0.24}
      minSize={[220, 520]}
      label="调整左右分栏"
      first={<DockPanel placement="left" label="左侧面板" />}
      second={
        <SplitPane
          initialRatio={0.64}
          minSize={[360, 260]}
          label="调整工作区与右侧分栏"
          first={<CenterArea />}
          second={<DockPanel placement="right" label="右侧面板" />}
        />
      }
    />
  );
}

export function EditorShell() {
  const mobileMode = useUiStore((s) => s.mobileMode);
  const mobileAssist = useUiStore((s) => s.settings.mobileAssistOnDesktop);
  const showVirtualKeys = mobileMode || mobileAssist;
  return (
    <div className="ff-shell">
      <TopBar />
      <div className="ff-shell__body">{mobileMode ? <MobileLayout /> : <DesktopLayout />}</div>
      {showVirtualKeys ? <VirtualKeys /> : null}
    </div>
  );
}
