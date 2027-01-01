/**
 * 编辑器壳（三区布局）：TopBar + 桌面三栏（左 dock / 中央工作区 / 右 dock，
 * SplitPane 分隔）或移动布局（底部 tab 导航）；移动模式或开启移动辅助时挂载虚拟按键条。
 */
import { useUiStore } from '@failfish-studio/editor';
import { cx, EmptyState, SplitPane, usePanelComponent } from '@failfish-studio/ui';
import { MobileLayout } from '../mobile/MobileLayout';
import { VirtualKeys } from '../mobile/VirtualKeys';
import { DockPanel } from './DockPanel';
import { TopBar } from './TopBar';
import { usePanelContributions } from './use-panel-contributions';

/**
 * 中央工作区：只挂 edit.workspace 一个面板——其余 center 贡献（变量/造型/声音/
 * 模块面板 edit.shaders 等）由 WorkspacePanel 内部以 tab 组渲染，避免双重渲染。
 * 直接挂载面板组件（不经 PanelHost accordion 卡片壳），扁平化不套框中框。
 */
function CenterArea() {
  const workspace = usePanelContributions().find(
    (p) => p.placement === 'center' && p.id === 'edit.workspace',
  );
  const Workspace = usePanelComponent(workspace?.component ?? '');
  if (workspace === undefined) {
    return (
      <EmptyState
        icon="grid"
        title="工作区面板未注册"
        description="等待编辑面板模块（workspace/stage 等）就绪后此处自动填充。"
      />
    );
  }
  if (Workspace === undefined) {
    return (
      <EmptyState
        icon="grid"
        title="工作区组件未注册"
        description={`等待面板组件 ${workspace.component} 注册后此处自动填充。`}
      />
    );
  }
  return <Workspace />;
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
    <div className={cx('ff-shell', mobileMode && 'ff-shell--mobile')}>
      <TopBar />
      <div className="ff-shell__body">{mobileMode ? <MobileLayout /> : <DesktopLayout />}</div>
      {showVirtualKeys ? <VirtualKeys /> : null}
    </div>
  );
}
