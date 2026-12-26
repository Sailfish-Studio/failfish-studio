/**
 * 调试器面板：
 * - 工具条：暂停/继续（vm.pause/resume）、单步（vm.stepOnce）、停止全部。
 * - 线程列表：vm.events thread-started/finished 维护（见 debugger-service）；
 *   点击线程 → 选中其节点并居中该脚本，入口块设为 currentBlockId（工作区高亮）。
 *   core VM 无每线程当前块 API（threads 私有），故高亮为「线程入口」而非执行位置。
 * - 断点列表（projectStore.breakpoints）：点击跳转工作区居中该脚本；一键清空。
 * - 变量监视：doc 默认值 + vm.snapshotVars() 运行时值合并；200ms 节流刷新。
 * - 性能：scene onFrame 统计 + vm.metrics（lastStepMs / blockTimes top10）；
 *   慢块提供「定位脚本」链接。
 * - 内存 / 对象计数：目标（本体+克隆）、线程、脚本块总数（遍历 doc）。
 */
import { IconButton, Icon } from '@failfish-studio/ui';
import { useProjectStore, projectActions } from '@failfish-studio/editor';
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { debuggerService, entryBlockIdOf, type ThreadRow } from '../services/debugger-service';
import { getRuntime } from '../runtime/editor-runtime';
import { centerScript } from '../workspace/drag-controller';

const REFRESH_MS = 200;

export function DebuggerPanel(): ReactNode {
  const doc = useProjectStore((s) => s.doc);
  const breakpoints = useProjectStore((s) => s.breakpoints);
  const threads = useSyncExternalStore(
    (cb: () => void) => debuggerService.subscribeThreads(cb),
    () => debuggerService.threadsSnapshot(),
    () => [],
  );
  const [, setTick] = useState(0);

  // 实时刷新（rAF 节流 200ms）：运行中才有意义
  useEffect(() => {
    const timer = window.setInterval(() => setTick((t) => t + 1), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, []);

  const rt = getRuntime();
  const vm = rt?.vm ?? null;
  const scene = rt?.scene ?? null;

  // ---------- 动作 ----------

  const pauseResume = (): void => {
    if (vm === null) return;
    if (vm.paused) vm.resume();
    else vm.pause();
    setTick((t) => t + 1);
  };
  const stepOnce = (): void => {
    vm?.stepOnce();
    setTick((t) => t + 1);
  };
  const stopAll = (): void => {
    rt?.stop();
    setTick((t) => t + 1);
  };

  const locateScript = (scriptId: string | null, nodeId: string | null, thread?: ThreadRow): void => {
    if (doc === null || scriptId === null) return;
    const owner = Object.values(doc.nodes).find((n) => n.scripts.some((s) => s.id === scriptId));
    const targetNode = nodeId !== null ? doc.nodes[nodeId] : undefined;
    const finalNode = targetNode ?? owner;
    if (finalNode !== undefined) projectActions.selectNode(finalNode.id);
    centerScript(scriptId);
    if (thread !== undefined) {
      const script = finalNode?.scripts.find((s) => s.id === scriptId);
      debuggerService.setCurrentBlockId(entryBlockIdOf(script));
    }
  };

  // ---------- 数据快照 ----------

  const liveThreads = threads.filter((t) => !t.ended);
  const vars =
    doc !== null
      ? doc.variables.map((v) => {
          const live = vm?.snapshotVars().get(v.id);
          return { id: v.id, name: v.name, cloud: v.cloud, value: live ?? v.value, live: vm !== null && live !== undefined };
        })
      : [];
  const lists =
    doc !== null
      ? doc.lists.map((l) => {
          const live = vm?.snapshotLists().get(l.id);
          return { id: l.id, name: l.name, length: live?.length ?? l.items.length };
        })
      : [];
  const blockTimes =
    vm !== null
      ? [...vm.metrics.blockTimes.entries()]
          .map(([opcode, t]) => ({ opcode, count: t.count, totalMs: t.totalMs, avg: t.count > 0 ? t.totalMs / t.count : 0 }))
          .sort((a, b) => b.totalMs - a.totalMs)
          .slice(0, 10)
      : [];
  const totalBlocks =
    doc !== null
      ? Object.values(doc.nodes).reduce((sum, n) => sum + n.scripts.reduce((s2, sc) => s2 + Object.keys(sc.blocks).length, 0), 0)
      : 0;
  const targets = vm?.targets().length ?? 0;
  const sceneStats = scene?.stats;

  const findScriptOfOpcode = (opcode: string): { nodeId: string; scriptId: string } | null => {
    if (doc === null) return null;
    for (const node of Object.values(doc.nodes)) {
      for (const script of node.scripts) {
        if (Object.values(script.blocks).some((b) => b.opcode === opcode)) {
          return { nodeId: node.id, scriptId: script.id };
        }
      }
    }
    return null;
  };

  const breakpointRows =
    doc === null
      ? []
      : [...breakpoints].flatMap((blockId) => {
          for (const node of Object.values(doc.nodes)) {
            for (const script of node.scripts) {
              if (script.blocks[blockId] !== undefined) {
                return [{ blockId, nodeId: node.id, nodeName: node.name, scriptId: script.id }];
              }
            }
          }
          return [];
        });

  return (
    <div className="ff-ed">
      <div className="ff-ed__bar">
        <span className="ff-ed__title">调试器</span>
        <IconButton
          icon={vm !== null && vm.paused ? 'play' : 'stop'}
          label={vm !== null && vm.paused ? '继续' : '暂停'}
          disabled={vm === null}
          onClick={pauseResume}
        />
        <IconButton icon="chevronRight" label="单步执行" disabled={vm === null} onClick={stepOnce} />
        <IconButton icon="close" label="停止全部" disabled={vm === null} onClick={stopAll} />
        {vm !== null && vm.paused ? <span className="ff-dbg__meter">已暂停</span> : null}
      </div>
      <div className="ff-ed__scroll">
        <section>
          <div className="ff-ed__row">
            <span className="ff-ed__section-title">线程</span>
            <span className="ff-dbg__meter">
              {liveThreads.length} 活跃 / {threads.length - liveThreads.length} 已结束
            </span>
          </div>
          <div className="ff-dbg__threads">
            {threads.length === 0 ? (
              <span className="ff-ed__hint">尚未有线程（点击舞台「运行」或单步启动）。</span>
            ) : (
              threads.slice(-12).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={`ff-dbg__thread${t.ended ? ' ff-dbg__thread--ended' : ''}`}
                  onClick={() => locateScript(t.scriptId, t.nodeId, t)}
                >
                  <Icon name="play" size={10} />
                  <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {t.nodeName}
                  </span>
                  <span>{t.ended ? '结束' : '运行中'}</span>
                </button>
              ))
            )}
          </div>
        </section>

        <section>
          <div className="ff-ed__row">
            <span className="ff-ed__section-title">断点</span>
            <button
              type="button"
              className="ff-ws-ctx__item ff-ws-ctx__item--danger"
              style={{ minHeight: 24, padding: '2px 8px' }}
              disabled={breakpoints.size === 0}
              onClick={() => {
                for (const id of [...breakpoints]) projectActions.toggleBreakpoint(id);
              }}
            >
              <Icon name="trash" size={12} />
              <span>清空</span>
            </button>
          </div>
          <div className="ff-dbg__breakpoints">
            {breakpointRows.length === 0 ? (
              <span className="ff-ed__hint">无断点。右键工作区积木可切换断点。</span>
            ) : (
              breakpointRows.map((b) => (
                <button
                  key={b.blockId}
                  type="button"
                  className="ff-dbg__thread"
                  onClick={() => locateScript(b.scriptId, b.nodeId)}
                >
                  <Icon name="terminal" size={10} />
                  <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {b.nodeName} · {b.blockId.slice(-6)}
                  </span>
                  <span>跳转</span>
                </button>
              ))
            )}
          </div>
        </section>

        <section>
          <span className="ff-ed__section-title">变量监视</span>
          {vars.length === 0 && lists.length === 0 ? (
            <span className="ff-ed__hint">工程尚无变量或列表（在「变量」页创建）。</span>
          ) : (
            <table className="ff-ed__table">
              <thead>
                <tr>
                  <th>变量</th>
                  <th>值</th>
                </tr>
              </thead>
              <tbody>
                {vars.map((v) => (
                  <tr key={v.id}>
                    <td>
                      {v.cloud ? '☁ ' : ''}
                      {v.name}
                    </td>
                    <td>
                      {v.live ? <strong>{String(v.value)}</strong> : <span>{String(v.value)}</span>}
                    </td>
                  </tr>
                ))}
                {lists.map((l) => (
                  <tr key={l.id}>
                    <td>▢ {l.name}</td>
                    <td>{l.length} 项</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section>
          <span className="ff-ed__section-title">性能</span>
          <dl style={{ margin: 0 }}>
            <div className="ff-dbg__metric">
              <dt className="ff-ed__hint">帧率 / 帧耗时</dt>
              <dd>
                {sceneStats !== undefined
                  ? `${Math.round(sceneStats.fps)} fps · ${sceneStats.frameMs.toFixed(2)} ms`
                  : '—'}
              </dd>
            </div>
            <div className="ff-dbg__metric">
              <dt className="ff-ed__hint">步进 / 渲染耗时</dt>
              <dd>
                {sceneStats !== undefined
                  ? `${sceneStats.stepMs.toFixed(2)} / ${sceneStats.renderMs.toFixed(2)} ms`
                  : '—'}
              </dd>
            </div>
            <div className="ff-dbg__metric">
              <dt className="ff-ed__hint">绘制调用</dt>
              <dd>{sceneStats !== undefined ? Math.round(sceneStats.drawCalls) : '—'}</dd>
            </div>
            <div className="ff-dbg__metric">
              <dt className="ff-ed__hint">上一步耗时</dt>
              <dd>{vm !== null ? `${vm.metrics.lastStepMs.toFixed(2)} ms` : '—'}</dd>
            </div>
          </dl>
          {blockTimes.length > 0 ? (
            <table className="ff-ed__table">
              <thead>
                <tr>
                  <th>慢积木 Top10（opcode）</th>
                  <th>次数</th>
                  <th>总耗时</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {blockTimes.map((b) => {
                  const loc = findScriptOfOpcode(b.opcode);
                  return (
                    <tr key={b.opcode}>
                      <td title={b.opcode}>{b.opcode}</td>
                      <td>{b.count}</td>
                      <td>{b.totalMs.toFixed(1)} ms</td>
                      <td>
                        {loc !== null ? (
                          <button
                            type="button"
                            className="ff-ws-ctx__item"
                            style={{ minHeight: 24, padding: '2px 8px', fontSize: 'var(--ff-font-size-xs)' }}
                            onClick={() => locateScript(loc.scriptId, loc.nodeId)}
                          >
                            定位脚本
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <span className="ff-ed__hint">运行后显示积木耗时排行（慢脚本定位）。</span>
          )}
        </section>

        <section>
          <span className="ff-ed__section-title">内存 / 对象计数</span>
          <dl style={{ margin: 0 }}>
            <div className="ff-dbg__metric">
              <dt className="ff-ed__hint">目标（本体 + 克隆）</dt>
              <dd>{targets}</dd>
            </div>
            <div className="ff-dbg__metric">
              <dt className="ff-ed__hint">线程数</dt>
              <dd>{vm?.metrics.threadsAlive ?? 0}</dd>
            </div>
            <div className="ff-dbg__metric">
              <dt className="ff-ed__hint">脚本块总数</dt>
              <dd>{totalBlocks}</dd>
            </div>
          </dl>
        </section>
      </div>
    </div>
  );
}
