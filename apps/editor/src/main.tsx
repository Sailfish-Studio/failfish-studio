/**
 * apps/editor 启动入口。
 * 顺序：设置装载 + DOM 副作用 → 设计系统注入 → 注册表组装 → 壳层注册 → 渲染 → PWA。
 */
import { createRoot } from 'react-dom/client';
import { applyDomSideEffects, loadSettings, useUiStore } from '@failfish-studio/editor';
import { installUiStyles } from '@failfish-studio/ui';
import { App } from './App';
import { bootModules } from './boot/modules';
import { registerApp } from './boot/register-app';
import { registerServiceWorker } from './mobile/pwa-install';

function boot(): void {
  // 1) 用户设置恢复 + <html data-*> 副作用（主题 / 动效 / 密度）
  const settings = loadSettings();
  applyDomSideEffects(settings);
  useUiStore.setState({ settings });
  // 2) 设计系统（tokens + 组件样式；幂等）
  installUiStyles();
  // 3) 统一注册表组装（engine / 核心积木 / 内置类库 / 懒加载入口）
  bootModules();
  // 4) 壳层面板与命令注册（含另一代理的编辑面板注册）
  registerApp();
  // 5) 渲染根组件
  createRoot(document.getElementById('root')!).render(<App />);
  // 6) PWA：Service Worker（生产构建 + https/localhost 环境）
  void registerServiceWorker();
}

boot();
