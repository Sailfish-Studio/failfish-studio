/**
 * 编辑器顶栏（三段式 48px）：
 * 左段 fish logo + 项目名（dirty 红点）、中段 撤销/重做/保存、
 * 右段 运行/停止/菜单（新建/管理器/.ffpack/HTML/移动模式/设置/关于）。
 * 移动模式：只留 logo + 运行/停止 + 菜单（撤销/重做/保存并入菜单）。
 */
import { useEffect, useMemo, useState } from 'react';
import { collectDocAssets, commandRegistry, historyStack, projectActions, useProjectStore, useUiStore } from '@failfish-studio/editor';
import { IconButton, Menu } from '@failfish-studio/ui';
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
  const playerBundleJs = __FF_PLAYER_BUNDLE__;
  try {
    const { exportHtml } = await import('@failfish-studio/packager');
    if (!isFunction(exportHtml)) return null;
    return async () => {
      const doc = useProjectStore.getState().doc;
      if (doc === null) return;
      try {
        if (!playerBundleJs || playerBundleJs.length < 100) {
          useUiStore.getState().pushToast('播放器运行时未构建：请先执行 bun run --cwd apps/player build 再导出', 'warn');
          return;
        }
        const result = exportHtml({
          doc,
          assets: collectDocAssets(doc),
          playerBundleJs,
          options: { title: doc.name },
        });
        download(result.filename, result.html, 'text/html');
        useUiStore.getState().pushToast(`已导出 ${result.filename}（${Math.round(result.totalBytes / 1024)} KB）`, 'success');
      } catch (err) {
        useUiStore.getState().pushToast(`导出 HTML 失败：${errorMessage(err)}`, 'error');
      }
    };
  } catch {
    return null;
  }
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
      // 注意：fn 是函数——直接 setHtmlExport(fn) 会被 React 当作 updater 调用 fn(prev)
      // （fn 为 async，状态会存成它返回的 Promise）。必须包一层惰性赋值。
      if (!cancelled) setHtmlExport(() => fn);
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
    // 移动模式顶栏不放撤销/重做/保存按钮，入口收进菜单（桌面在中段常驻）
    ...(mobileMode
      ? [
          { id: 'project.undo', label: '撤销', disabled: !canUndo },
          { id: 'project.redo', label: '重做', disabled: !canRedo },
          { id: 'project.save', label: '保存' },
        ]
      : []),
    { id: 'project.new', label: '新建项目' },
    { id: 'project.openManager', label: '打开项目管理器' },
    { id: 'project.export', label: '导出 .ffpack' },
    ...(htmlExport !== null ? [{ id: 'app.exportHtml', label: '导出 HTML' }] : []),
    {
      id: 'ui.mobileMode',
      label: '移动模式',
      icon: mobileMode ? ('check' as const) : undefined,
    },
    { id: 'app.openSettings', label: '设置' },
    { id: 'app.about', label: '关于 failfish Studio' },
  ];

  return (
    <header className="ff-topbar">
      <div className="ff-topbar__left">
        <svg className="ff-topbar__logo" viewBox="0 0 128 128" aria-hidden="true">
          <rect x="4" y="4" width="120" height="120" rx="28" fill="var(--ff-accent)" />
          <path d="M30 64c14-20 34-24 50-14l14-12v52L80 78c-16 10-36 6-50-14z" fill="#fff" opacity="0.92" />
          <circle cx="42" cy="58" r="4" fill="var(--ff-accent)" />
        </svg>
        {!mobileMode ? (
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
            {dirty ? <span className="ff-topbar__dirty" title="有未保存的修改" aria-label="有未保存的修改" /> : null}
          </div>
        ) : null}
      </div>

      {!mobileMode ? (
        <div className="ff-topbar__center" role="toolbar" aria-label="撤销、重做与保存">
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
          <IconButton icon="save" label="保存" onClick={() => void commandRegistry.execute('project.save')} />
        </div>
      ) : null}

      <div className="ff-topbar__right">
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
        <span className="ff-topbar__sep" aria-hidden="true" />
        <Menu
          align="end"
          trigger={<span className="ff-topbar__menu-label" aria-hidden="true">☰</span>}
          label="主菜单"
          items={menuItems}
          onSelect={(id) => {
            if (id === 'ui.mobileMode') {
              useUiStore.getState().setMobileMode(!mobileMode);
              return;
            }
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
      </div>
    </header>
  );
}
