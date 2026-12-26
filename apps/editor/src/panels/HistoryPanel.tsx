/**
 * 历史面板（'pm.history'，placement left）：historyStack 快照列表虚拟滚动，
 * 当前指针高亮，点击/键盘跳转（projectActions.jumpTo），顶部撤销/重做。
 */
import { useMemo } from 'react';
import { historyStack, projectActions, useProjectStore } from '@failfish-studio/editor';
import { Button, cx, EmptyState, VirtualList } from '@failfish-studio/ui';
import type { HistoryEntry } from '@failfish-studio/editor';

function formatTime(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export function HistoryPanel() {
  // version 每次 doc 变化自增 → 历史栈变化时重取列表与指针
  const version = useProjectStore((s) => s.version);
  const entries = useMemo<HistoryEntry[]>(() => historyStack.list(), [version]);
  const pointer = historyStack.pointerIndex();

  return (
    <div className="ff-history">
      <div className="ff-history__actions">
        <Button size="sm" disabled={!historyStack.canUndo()} onClick={() => projectActions.undo()}>
          撤销
        </Button>
        <Button size="sm" disabled={!historyStack.canRedo()} onClick={() => projectActions.redo()}>
          重做
        </Button>
      </div>
      {entries.length === 0 ? (
        <EmptyState icon="undo" title="暂无历史记录" description="编辑项目后，每一步都会出现在这里。" />
      ) : (
        <VirtualList
          className="ff-history__list"
          items={entries}
          rowHeight={44}
          ariaLabel="历史记录"
          selectedIndex={pointer >= 0 ? pointer : undefined}
          onSelectedIndexChange={(index) => projectActions.jumpTo(index)}
          renderRow={(entry, index) => (
            <button
              type="button"
              className={cx('ff-history__row', index === pointer && 'ff-history__row--current')}
              aria-current={index === pointer ? 'true' : undefined}
              onClick={() => projectActions.jumpTo(index)}
            >
              <span className="ff-history__label" title={entry.label}>
                {entry.label}
              </span>
              <span className="ff-history__time">{formatTime(entry.ts)}</span>
            </button>
          )}
        />
      )}
    </div>
  );
}
