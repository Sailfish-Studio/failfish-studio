/**
 * 工作区命令集：删除选中积木、复制选中脚本、放大/缩小/重置视图、切换断点。
 * 经 commandRegistry 注册（快捷键立即生效），并同步为 hub 'command' 贡献
 * （供命令面板 / 菜单 / 工具栏发现）。运行/停止等命令由壳层注册，不在此处。
 */
import type { CommandContribution, RegistryHub } from '@failfish-studio/core';
import { duplicateScript, removeBlock } from '@failfish-studio/core';
import { commandRegistry, projectActions, useProjectStore } from '@failfish-studio/editor';
import { blockSelection } from './selection';
import { resetView, zoomBy } from './drag-controller';

export function registerWorkspaceCommands(hub: RegistryHub): void {
  /** 在文档中定位块所在节点/脚本 */
  const locate = (
    blockId: string,
  ): { nodeId: string; scriptId: string } | null => {
    const doc = useProjectStore.getState().doc;
    if (doc === null) return null;
    for (const node of Object.values(doc.nodes)) {
      for (const script of node.scripts) {
        if (script.blocks[blockId] !== undefined) return { nodeId: node.id, scriptId: script.id };
      }
    }
    return null;
  };

  const handlers: Record<string, () => void> = {
    'workspace.deleteSelected': (): void => {
      const blockId = blockSelection.get();
      if (blockId === null) return;
      const loc = locate(blockId);
      if (loc === null) return;
      projectActions.apply('删除积木', (d) => {
        removeBlock(d, loc.nodeId, loc.scriptId, blockId);
      });
      blockSelection.set(null);
    },
    'workspace.duplicateSelected': (): void => {
      const blockId = blockSelection.get();
      if (blockId === null) return;
      const loc = locate(blockId);
      if (loc === null) return;
      const doc = useProjectStore.getState().doc;
      const script = doc?.nodes[loc.nodeId]?.scripts.find((s) => s.id === loc.scriptId);
      if (script === undefined) return;
      projectActions.apply('复制脚本', (d) => {
        duplicateScript(d, loc.nodeId, loc.scriptId, script.x + 48, script.y + 48);
      });
    },
    'workspace.zoomIn': (): void => zoomBy(1.2),
    'workspace.zoomOut': (): void => zoomBy(1 / 1.2),
    'workspace.zoomReset': (): void => resetView(),
    'workspace.toggleBreakpoint': (): void => {
      const blockId = blockSelection.get();
      if (blockId !== null) projectActions.toggleBreakpoint(blockId);
    },
  };

  const defs: Array<{ id: string; title: string; shortcut: string }> = [
    { id: 'workspace.deleteSelected', title: '删除选中积木', shortcut: 'Delete' },
    { id: 'workspace.duplicateSelected', title: '复制选中脚本', shortcut: 'Mod+D' },
    { id: 'workspace.zoomIn', title: '放大工作区', shortcut: 'Mod+=' },
    { id: 'workspace.zoomOut', title: '缩小工作区', shortcut: 'Mod+-' },
    { id: 'workspace.zoomReset', title: '重置视图', shortcut: 'Mod+0' },
    { id: 'workspace.toggleBreakpoint', title: '切换断点', shortcut: 'F9' },
  ];

  for (const def of defs) {
    commandRegistry.register({
      id: def.id,
      title: def.title,
      shortcut: def.shortcut,
      run: handlers[def.id] ?? (() => {}),
    });
    hub.modules.addContribution({
      kind: 'command',
      id: def.id,
      module: 'app-editor-panels',
      title: def.title,
      shortcut: def.shortcut,
      handler: handlers[def.id] ?? (() => {}),
    } satisfies CommandContribution);
  }
}
