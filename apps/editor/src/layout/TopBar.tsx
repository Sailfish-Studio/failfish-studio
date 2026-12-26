/**
 * 编辑器顶栏：返回项目管理器、可编辑项目名（dirty *）、运行/停止、撤销/重做、
 * 保存、导出、菜单（新建/管理器/.ffpack/HTML/设置/关于）、移动模式切换。
 */
import { useEffect, useMemo, useState } from 'react';
import { collectDocAssets, commandRegistry, historyStack, projectActions, useProjectStore, useUiStore } from '@failfish-studio/editor';
import { Button, IconButton, Menu, Toolbar, ToolbarSeparator } from '@failfish-studio/ui';
import { getRuntime, type RuntimeHandle } from '../runtime/editor-runtime';

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** editor-runtime 契约：getRuntime 在舞台未挂载前可能抛出（另一代理实现的桩），就地收敛 */
function readRuntime(): RuntimeHandle | null {
  try {
    return getRuntime();
  } catch {
    return null;
  }
}

function isFunction(v: unknown): v is (...args: unknown[]) => unknown {
  return typeof v === 'function';
}

/**
 * 探测 packager 的 HTML 导出（按需动态 import，未就绪则隐藏菜单项）。
 * packager 为并行开发中的可选导出器，导出函数名不进入编译期依赖，运行期鸭子探测。
 */
async function probeHtmlExport(): Promise<(() => Promise<void>) | null> {
  type PackagerModule = Record<string, unknown>;
  let ns: PackagerModule;
  try {
    ns = (await import('@failfish-studio/packager')) as PackagerModule;
  } catch {
    return null;
  }
  for (const name of ['exportHtml', 'buildHtml', 'packageHtml', 'exportToHtml', 'packageProject', 'build']) {
    const candidate = ns[name];
    if (isFunction(candidate)) {
      return async () => {
        const doc = useProjectStore.getState().doc;
        if (doc === null) return;
        try {
          const result = await candidate(doc, collectDocAssets(doc));
          if (result !== null && typeof result === 'object' && 'filename' in result) {
            const pack = result as { filename?: unknown; content?: unknown };
            if (typeof pack.filename === 'string' && typeof pack.content === 'string') {
              download(pack.filename, pack.content, 'text/html');
              useUiStore.getState().pushToast(`已导出 ${pack.filename}`, 'success');
              return;
            }
          }
          if (typeof result === 'string') {
            download(`${doc.name || 'project'}.html`, result, 'text/html');
            useUiStore.getState().pushToast('已导出 HTML', 'success');
            return;
          }
          useUiStore.getState().pushToast('导出器返回了无法识别的结果', 'warn');
        } catch (err) {
          useUiStore.getState().pushToast(`导出 HTML 失败：${errorMessage(err)}`, 'error');
        }
      };
    }
  }
  return null;
}

function download(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function TopBar() {
  const doc = useProjectStore((s) => s.doc);
  const version = useProjectStore((s) => s.version);
  const dirty = useProjectStore((s) => s.dirty);
  const mobileMode = useUiStore((s) => s.mobileMode);
  const [name, setName] = useState(doc?.name ?? '');
  const [htmlExport, setHtmlExport] = useState<(() => Promise<void>) | null>(null);
  const [runtimeReady, setRuntimeReady] = useState(false);

  useEffect(() => {
    setName(doc?.name ?? '');
  }, [doc?.id, doc?.name]);

  useEffect(() => {
    let cancelled = false;
    void probeHtmlExport().then((fn) => {
      if (!cancelled) setHtmlExport(fn);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // 舞台面板挂载后 getRuntime() 才可用（晚于 TopBar 首帧）——轮询同步可用态
  useEffect(() => {
    let on = readRuntime() !== null;
    setRuntimeReady(on);
    const timer = window.setInterval(() => {
      const next = readRuntime() !== null;
      if (next !== on) {
        on = next;
        setRuntimeReady(next);
      }
    }, 500);
    return () => window.clearInterval(timer);
  }, []);
  const runtime = runtimeReady ? readRuntime() : null;
  const canUndo = useMemo(() => historyStack.canUndo(), [version]);
  const canRedo = useMemo(() => historyStack.canRedo(), [version]);

  const commitName = (): void => {
    const trimmed = name.trim();
    if (doc === null || trimmed.length === 0 || trimmed === doc.name) {
      setName(doc?.name ?? '');
      return;
    }
    const next = trimmed;
    projectActions.apply('重命名工程', (d) => {
      d.name = next;
    });
  };

  const menuItems = [
    { id: 'project.new', label: '新建项目' },
    { id: 'project.openManager', label: '打开项目管理器' },
    { id: 'project.export', label: '导出 .ffpack' },
    ...(htmlExport !== null ? [{ id: 'app.exportHtml', label: '导出 HTML' }] : []),
    { id: 'app.openSettings', label: '设置' },
    { id: 'app.about', label: '关于（AGPL 与 NOTICE）' },
  ];

  return (
    <header className="ff-topbar">
      <Toolbar className="ff-topbar__toolbar" aria-label="编辑器主工具栏">
        <IconButton
          icon="grid"
          label="返回项目管理器"
          onClick={() => void commandRegistry.execute('project.openManager')}
        />
        <div className="ff-topbar__project">
          <input
            className="ff-topbar__name"
            value={name}
            aria-label="项目名称（回车或失焦后生效）"
            spellCheck={false}
            onChange={(e) => setName(e.currentTarget.value)}
            onBlur={commitName}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') {
                setName(doc?.name ?? '');
                e.currentTarget.blur();
              }
            }}
          />
          {dirty ? (
            <span className="ff-topbar__dirty" title="有未保存的修改" aria-label="有未保存的修改">
              *
            </span>
          ) : null}
        </div>

        <ToolbarSeparator />

        <IconButton
          icon="play"
          label="运行项目"
          variant="solid"
          disabled={runtime === null}
          title={runtime === null ? '运行时未就绪（舞台未挂载）' : '运行项目'}
          onClick={() => void commandRegistry.execute('project.run')}
        />
        <IconButton
          icon="stop"
          label="停止项目"
          disabled={runtime === null}
          onClick={() => void commandRegistry.execute('project.stop')}
        />

        <ToolbarSeparator />

        <IconButton
          icon="undo"
          label="撤销"
          disabled={!canUndo}
          onClick={() => void commandRegistry.execute('project.undo')}
        />
        <IconButton
          icon="redo"
          label="重做"
          disabled={!canRedo}
          onClick={() => void commandRegistry.execute('project.redo')}
        />

        <ToolbarSeparator />

        <Button size="sm" onClick={() => void commandRegistry.execute('project.save')}>
          保存
        </Button>
        <Button size="sm" onClick={() => void commandRegistry.execute('project.export')}>
          导出
        </Button>

        <div className="ff-topbar__spacer" />

        <Button
          size="sm"
          className="ff-topbar__mobile-toggle"
          onClick={() => useUiStore.getState().setMobileMode(!mobileMode)}
        >
          {mobileMode ? '桌面模式' : '移动模式'}
        </Button>
        <Menu
          align="end"
          trigger={<span className="ff-topbar__menu-label">菜单</span>}
          label="主菜单"
          items={menuItems}
          onSelect={(id) => {
            if (id === 'app.about') {
              useUiStore.getState().setDialog('app.about');
              return;
            }
            if (id === 'app.exportHtml') {
              void htmlExport?.();
              return;
            }
            void commandRegistry.execute(id);
          }}
        />
      </Toolbar>
    </header>
  );
}
