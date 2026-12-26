/**
 * 编辑器 UI 状态（zustand）：设置、面板开关、对话框、舞台工作区视口、
 * 移动模式与通知（toast）。
 * 设置持久化到 localStorage('ff-settings')，并同步 <html data-*> DOM 副作用，
 * 供 CSS 变量主题 / 动效降级 / 密度切换使用。
 */
import { create } from 'zustand/react';

export type ThemePref = 'light' | 'dark' | 'system';
export type DensityPref = 'comfortable' | 'compact';
export type MotionPref = 'full' | 'reduced' | 'off';
export type ToastKind = 'info' | 'success' | 'error' | 'warn';

export interface Toast {
  id: string;
  text: string;
  kind: ToastKind;
}

export interface EditorSettings {
  theme: ThemePref;
  density: DensityPref;
  motion: MotionPref;
  /** 云变量服务器（用户可配置；见 AGENTS.md：这是默认允许的唯一网络端点） */
  cloudServerUrl: string;
  cloudUsername: string;
  /** MCP 桥默认关闭，需用户显式开启（AI 边界） */
  mcpEnabled: boolean;
  /** 桌面端是否启用移动辅助交互 */
  mobileAssistOnDesktop: boolean;
  /** 命令 id → 快捷键覆盖（用户自定义键位） */
  keymapOverrides: Record<string, string>;
}

export interface WorkspaceViewport {
  x: number;
  y: number;
  zoom: number;
}

export const SETTINGS_STORAGE_KEY = 'ff-settings';

export const DEFAULT_SETTINGS: Readonly<EditorSettings> = {
  theme: 'system',
  density: 'comfortable',
  motion: 'full',
  cloudServerUrl: 'wss://clouddata.turbowarp.org',
  cloudUsername: '',
  mcpEnabled: false,
  mobileAssistOnDesktop: false,
  keymapOverrides: {},
};

const THEMES: readonly ThemePref[] = ['light', 'dark', 'system'];
const DENSITIES: readonly DensityPref[] = ['comfortable', 'compact'];
const MOTIONS: readonly MotionPref[] = ['full', 'reduced', 'off'];

let toastSeq = 0;
/** toast 自动消失时间（ms）；错误类停留更久 */
const TOAST_TTL_MS = 6000;
const TOAST_TTL_ERROR_MS = 10000;

function defaultSettings(): EditorSettings {
  return { ...DEFAULT_SETTINGS, keymapOverrides: {} };
}

function pickEnum<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

/** 从 localStorage 恢复设置，并与默认值合并（损坏的存储内容一律回落默认）。 */
export function loadSettings(): EditorSettings {
  const result = defaultSettings();
  if (typeof localStorage === 'undefined') return result;
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return result;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return result;
    const stored = parsed as Partial<Record<keyof EditorSettings, unknown>>;
    result.theme = pickEnum(stored.theme, THEMES, result.theme);
    result.density = pickEnum(stored.density, DENSITIES, result.density);
    result.motion = pickEnum(stored.motion, MOTIONS, result.motion);
    if (typeof stored.cloudServerUrl === 'string') result.cloudServerUrl = stored.cloudServerUrl;
    if (typeof stored.cloudUsername === 'string') result.cloudUsername = stored.cloudUsername;
    if (typeof stored.mcpEnabled === 'boolean') result.mcpEnabled = stored.mcpEnabled;
    if (typeof stored.mobileAssistOnDesktop === 'boolean') {
      result.mobileAssistOnDesktop = stored.mobileAssistOnDesktop;
    }
    if (typeof stored.keymapOverrides === 'object' && stored.keymapOverrides !== null) {
      for (const [cmdId, shortcut] of Object.entries(stored.keymapOverrides as Record<string, unknown>)) {
        if (typeof shortcut === 'string') result.keymapOverrides[cmdId] = shortcut;
      }
    }
    return result;
  } catch {
    return result;
  }
}

function persistSettings(s: EditorSettings): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(s));
  } catch {
    // 私密模式等场景写入失败：内存态仍生效，静默忽略
  }
}

/** 解析主题偏好：system 跟随 prefers-color-scheme。 */
export function resolveTheme(theme: ThemePref): 'light' | 'dark' {
  if (theme === 'light' || theme === 'dark') return theme;
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'light';
}

/**
 * 把设置写到 <html> 的 data-* 属性（主题 / 动效 / 密度）。
 * 纯写入函数：apps 可在 prefers-color-scheme 变化时再次调用以刷新 system 主题。
 */
export function applyDomSideEffects(s: EditorSettings): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.theme = resolveTheme(s.theme);
  root.dataset.motion = s.motion;
  root.dataset.density = s.density;
}

export interface UiState {
  settings: EditorSettings;
  openPanels: Record<string, boolean>;
  activeDialog: string | null;
  workspace: WorkspaceViewport;
  mobileMode: boolean;
  toasts: Toast[];
  setSettings(partial: Partial<EditorSettings>): void;
  togglePanel(id: string): void;
  setDialog(id: string | null): void;
  panWorkspace(dx: number, dy: number): void;
  /** factor > 1 放大、< 1 缩小；围绕 (centerX, centerY) 缩放并同步平移量 */
  zoomWorkspace(factor: number, centerX?: number, centerY?: number): void;
  setMobileMode(on: boolean): void;
  pushToast(text: string, kind?: ToastKind): string;
  dismissToast(id: string): void;
}

const ZOOM_MIN = 0.1;
const ZOOM_MAX = 8;

export const useUiStore = create<UiState>((set, get) => ({
  settings: loadSettings(),
  openPanels: {},
  activeDialog: null,
  workspace: { x: 0, y: 0, zoom: 1 },
  mobileMode: false,
  toasts: [],

  setSettings: (partial) => {
    const current = get().settings;
    const next: EditorSettings = {
      ...current,
      ...partial,
      keymapOverrides: { ...current.keymapOverrides, ...(partial.keymapOverrides ?? {}) },
    };
    persistSettings(next);
    applyDomSideEffects(next);
    set({ settings: next });
  },

  togglePanel: (id) => {
    set((s) => ({ openPanels: { ...s.openPanels, [id]: !s.openPanels[id] } }));
  },

  setDialog: (id) => {
    set({ activeDialog: id });
  },

  panWorkspace: (dx, dy) => {
    set((s) => ({ workspace: { ...s.workspace, x: s.workspace.x + dx, y: s.workspace.y + dy } }));
  },

  zoomWorkspace: (factor, centerX = 0, centerY = 0) => {
    if (!Number.isFinite(factor) || factor <= 0) return;
    set((s) => {
      const { x, y, zoom } = s.workspace;
      const clamped = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom * factor));
      const applied = zoom > 0 ? clamped / zoom : 1;
      if (applied === 1) return { workspace: s.workspace };
      return { workspace: { x: centerX - (centerX - x) * applied, y: centerY - (centerY - y) * applied, zoom: clamped } };
    });
  },

  setMobileMode: (on) => {
    set({ mobileMode: on });
  },

  pushToast: (text, kind = 'info') => {
    const id = `ff_toast_${++toastSeq}`;
    const toast: Toast = { id, text, kind };
    set((s) => ({ toasts: [...s.toasts, toast] }));
    const ttl = kind === 'error' ? TOAST_TTL_ERROR_MS : TOAST_TTL_MS;
    setTimeout(() => {
      get().dismissToast(id);
    }, ttl);
    return id;
  },

  dismissToast: (id) => {
    set((s) => (s.toasts.some((t) => t.id === id) ? { toasts: s.toasts.filter((t) => t.id !== id) } : s));
  },
}));
