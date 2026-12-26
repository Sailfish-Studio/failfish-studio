/**
 * 应用根组件：启动屏过渡、屏幕切换（项目管理器 ⇄ 编辑器壳）、
 * 对话框层、toast 层、全局快捷键、系统主题跟随与离开守卫。
 */
import { useEffect, useState } from 'react';
import {
  applyDomSideEffects,
  commandRegistry,
  mcpBridge,
  useProjectStore,
  useUiStore,
} from '@failfish-studio/editor';
import { cx, getMotionLevel, Spinner } from '@failfish-studio/ui';
import { EditorShell } from './layout/EditorShell';
import { AboutDialog } from './layout/AboutDialog';
import { ToastStack } from './layout/ToastStack';
import { ExtensionsDialog } from './panels/ExtensionsDialog';
import { SettingsDialog } from './panels/SettingsDialog';
import { getVirtualModifiers } from './mobile/VirtualKeys';
import { useMobileMode } from './mobile/useMobileMode';
import { initInstallPrompt } from './mobile/pwa-install';
import { ProjectManagerScreen } from './screens/project-manager/ProjectManagerScreen';
import { getBootHub } from './boot/modules';

type SplashPhase = 'hidden' | 'show' | 'fade' | 'gone';

/** 系统主题跟随：theme='system' 时 prefers-color-scheme 变化 → 重新写 data-theme */
function useSystemThemeSync(): void {
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const sync = (): void => applyDomSideEffects(useUiStore.getState().settings);
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);
}

/** 全局快捷键分发；虚拟修饰键（移动端按键条）按住时合成带修饰的事件重试一次 */
function useGlobalShortcuts(): void {
  useEffect(() => {
    const onKeydown = (e: KeyboardEvent): void => {
      if (commandRegistry.handleKeydown(e)) return;
      const virtual = getVirtualModifiers();
      if (!virtual.ctrl && !virtual.alt && !virtual.shift) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return; // 已有实体修饰键
      const synthetic = new KeyboardEvent('keydown', {
        key: e.key,
        code: e.code,
        bubbles: false,
        cancelable: true,
        ctrlKey: virtual.ctrl,
        altKey: virtual.alt,
        shiftKey: virtual.shift,
        metaKey: false,
      });
      if (commandRegistry.handleKeydown(synthetic)) e.preventDefault();
    };
    document.addEventListener('keydown', onKeydown);
    return () => document.removeEventListener('keydown', onKeydown);
  }, []);
}

/** dirty 工程关闭/刷新前提示 */
function useBeforeUnloadGuard(): void {
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent): void => {
      if (!useProjectStore.getState().dirty) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);
}

/** 设置里开启过 MCP 的，启动时恢复桥状态（默认关闭） */
function useMcpRestore(): void {
  useEffect(() => {
    if (useUiStore.getState().settings.mcpEnabled) {
      try {
        mcpBridge.enable();
      } catch {
        // 恢复失败不影响启动
      }
    }
  }, []);
}

/**
 * 工程声明的内置可选模块（模板自动装载清单，如 3D 模板的 module-3d）按需懒加载：
 * boot/modules.ts 的 entry resolver 提供动态 import，ModuleRegistry.load 失败隔离。
 */
function useProjectModules(): void {
  const docId = useProjectStore((s) => s.doc?.id ?? null);
  useEffect(() => {
    if (docId === null) return;
    const doc = useProjectStore.getState().doc;
    if (doc === null) return;
    const hub = getBootHub();
    const wanted = [
      ...doc.extensions.map((e) => e.id),
      ...doc.plugins.map((p) => p.id),
    ].filter((id) => hub.modules.has(id) && hub.modules.state(id) !== 'loaded');
    for (const id of wanted) {
      if (LAZY_MODULE_IDS.includes(id)) void hub.modules.load(id);
    }
  }, [docId]);
}

const LAZY_MODULE_IDS = ['module-3d', 'module-shaders', 'module-animation'];

/** 品牌启动过渡层：编辑器首帧后淡出（300ms opacity），动效降级时瞬时移除 */
function StartupSplash({ phase, onGone }: { phase: SplashPhase; onGone(): void }): React.ReactNode {
  useEffect(() => {
    if (phase !== 'fade') return;
    if (getMotionLevel() !== 'full') {
      onGone();
      return;
    }
    const timer = window.setTimeout(onGone, 360);
    return () => window.clearTimeout(timer);
  }, [phase, onGone]);
  if (phase === 'hidden' || phase === 'gone') return null;
  return (
    <div
      className={cx('ff-splash', phase === 'fade' && 'ff-splash--fade')}
      aria-hidden="true"
      onTransitionEnd={phase === 'fade' ? onGone : undefined}
    >
      <div className="ff-splash__brand">
        <svg className="ff-splash__logo" viewBox="0 0 128 128" aria-hidden="true">
          <rect x="4" y="4" width="120" height="120" rx="28" fill="var(--ff-accent)" />
          <path d="M30 64c14-20 34-24 50-14l14-12v52L80 78c-16 10-36 6-50-14z" fill="#fff" opacity="0.92" />
          <circle cx="42" cy="58" r="4" fill="var(--ff-accent)" />
        </svg>
        <div className="ff-splash__name">failfish Studio</div>
        <Spinner size="sm" label="正在启动编辑器" />
      </div>
    </div>
  );
}

export function App() {
  const hasProject = useProjectStore((s) => s.doc !== null);
  const [splash, setSplash] = useState<SplashPhase>('hidden');

  useSystemThemeSync();
  useMobileMode();
  useGlobalShortcuts();
  useBeforeUnloadGuard();
  useMcpRestore();
  useProjectModules();
  useEffect(() => {
    void initInstallPrompt();
  }, []);

  // 选择/创建项目后：先渲染编辑器（首帧）+ 全屏过渡层，下一帧开始淡出避免白屏
  useEffect(() => {
    if (!hasProject) {
      setSplash('hidden');
      return;
    }
    setSplash('show');
    const raf = requestAnimationFrame(() => setSplash('fade'));
    return () => cancelAnimationFrame(raf);
  }, [hasProject]);

  return (
    <div className="ff-app">
      {hasProject ? <EditorShell /> : <ProjectManagerScreen />}
      <DialogLayer />
      <ToastStack />
      <StartupSplash phase={splash} onGone={() => setSplash('gone')} />
    </div>
  );
}

/** modal 面板（placement 'modal' 的贡献）以 Dialog 呈现，宿主是 App 的对话框层 */
function DialogLayer() {
  const activeDialog = useUiStore((s) => s.activeDialog);
  const close = () => useUiStore.getState().setDialog(null);
  return (
    <>
      <SettingsDialog open={activeDialog === 'app.settings'} onClose={close} />
      <ExtensionsDialog open={activeDialog === 'app.extensions'} onClose={close} />
      <AboutDialog open={activeDialog === 'app.about'} onClose={close} />
    </>
  );
}
