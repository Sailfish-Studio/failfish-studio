/**
 * PWA 安装与 Service Worker：
 * - initInstallPrompt()：捕获 beforeinstallprompt（可安装横幅按钮用）；
 * - registerServiceWorker()：生产构建 + https/localhost 环境注册 /sw.js，
 *   controllerchange → toast「已更新，刷新生效」。
 * - iOS 说明文案所需的 standalone / UA 检测。
 */
import { useUiStore } from '@failfish-studio/editor';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch {
      // 监听器异常不影响其余监听器
    }
  }
}

let initialized = false;

/** 捕获浏览器的安装横幅事件（幂等；App 挂载时调用一次） */
export function initInstallPrompt(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e as BeforeInstallPromptEvent;
    notify();
  });
  // 用户从浏览器菜单安装后，机会作废：移除按钮
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    notify();
  });
}

export function getInstallPrompt(): BeforeInstallPromptEvent | null {
  return deferredPrompt;
}

/** 订阅安装可用性变化（beforeinstallprompt / appinstalled）；返回退订函数 */
export function onInstallAvailabilityChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 触发安装提示；完成后（无论接受与否）移除入口（dispose 前移除语义） */
export async function promptInstall(): Promise<void> {
  if (deferredPrompt === null) return;
  const prompt = deferredPrompt;
  try {
    await prompt.prompt();
    await prompt.userChoice;
  } catch {
    // 提示失败（如浏览器策略变化）：静默移除入口
  } finally {
    deferredPrompt = null;
    notify();
  }
}

export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return window.matchMedia('(display-mode: standalone)').matches || nav.standalone === true;
}

/** iOS Safari 识别（用于「分享 → 添加到主屏幕」说明文案） */
export function isIos(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

/**
 * 注册 Service Worker（main.tsx 调用）。
 * 仅生产构建 + https/localhost 环境；开发服务器不注册（避免缓存干扰 HMR）。
 */
export async function registerServiceWorker(): Promise<void> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  if (!import.meta.env.PROD) return;
  const { protocol, hostname } = window.location;
  if (protocol !== 'https:' && hostname !== 'localhost' && hostname !== '127.0.0.1') return;
  try {
    // 记录注册前是否已有 controller：首次激活不算「更新」，不弹 toast
    let hadController = navigator.serviceWorker.controller !== null;
    await navigator.serviceWorker.register('/sw.js');
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      const wasUpdate = hadController;
      hadController = true;
      if (!wasUpdate) return; // 首次安装接管，静默
      useUiStore.getState().pushToast('已更新到新版本，刷新页面后生效', 'info');
    });
  } catch (err) {
    console.warn('[pwa] Service Worker 注册失败', err);
  }
}
