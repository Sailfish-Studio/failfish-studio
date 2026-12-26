/**
 * 面板贡献订阅：统一注册表中的 'panel' 贡献 → React 状态。
 * 贡献变化（模块装卸/面板代理注册）自动同步，壳层布局随之增删。
 */
import { useEffect, useState } from 'react';
import type { PanelContribution } from '@failfish-studio/core';
import { withViewTransition } from '@failfish-studio/ui';
import { useUiStore } from '@failfish-studio/editor';
import { getBootHub } from '../boot/modules';

/** 默认收起的面板（其余 placement 匹配的面板默认展开） */
export const DEFAULT_CLOSED_PANELS: ReadonlySet<string> = new Set(['edit.debugger', 'pm.history']);

export function isPanelOpen(id: string, openPanels: Readonly<Record<string, boolean>>): boolean {
  const override = openPanels[id];
  if (override !== undefined) return override;
  return !DEFAULT_CLOSED_PANELS.has(id);
}

/** 面板开合（useUiStore.openPanels），进出经 View Transition */
export function setPanelOpen(id: string, open: boolean): void {
  withViewTransition('ff-panel', () => {
    useUiStore.setState((s) => ({ openPanels: { ...s.openPanels, [id]: open } }));
  });
}

export function usePanelContributions(): PanelContribution[] {
  const [panels, setPanels] = useState<PanelContribution[]>(() => getBootHub().modules.getContributions('panel'));
  useEffect(() => {
    const hub = getBootHub();
    const sync = (): void => setPanels(hub.modules.getContributions('panel'));
    sync();
    return hub.modules.bus.on('contribution:changed', (payload) => {
      if (payload.kind === 'panel') sync();
    });
  }, []);
  return panels;
}

/**
 * 把 openPanels 与面板贡献对齐：新出现的面板按默认表取值，
 * 既有覆盖保持不变（使 useUiStore.togglePanel 的翻转语义成立）。
 */
export function useSeededOpenPanels(panels: readonly PanelContribution[]): void {
  useEffect(() => {
    useUiStore.setState((s) => {
      const next: Record<string, boolean> = { ...s.openPanels };
      let changed = false;
      for (const p of panels) {
        if (next[p.id] === undefined) {
          next[p.id] = !DEFAULT_CLOSED_PANELS.has(p.id);
          changed = true;
        }
      }
      return changed ? { openPanels: next } : s;
    });
  }, [panels]);
}
