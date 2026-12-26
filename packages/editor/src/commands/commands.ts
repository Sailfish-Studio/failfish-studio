/**
 * 编辑器命令注册中心：内置命令、模块 'command' 贡献同步、快捷键分发。
 * 快捷键书写格式：Ctrl/Cmd/CmdOrCtrl/Mod + Alt + Shift + Key（大小写不敏感），
 * 例 'Mod+S'、'Ctrl+Shift+P'、'F5'。用户可通过 EditorSettings.keymapOverrides
 * 按命令 id 覆盖快捷键。
 */
import type { RegistryHub } from '@failfish-studio/core';
import { projectActions } from '../state/project-store';
import { useUiStore } from '../state/ui-store';

export interface EditorCommand {
  id: string;
  title: string;
  shortcut?: string;
  run(arg?: unknown): void | Promise<void>;
}

/** 注册中心对外注入的宿主行为（apps 层接线：保存/导出/新建/运行等） */
export interface CoreCommandDeps {
  saveProject(): Promise<void>;
  exportProject(): Promise<void>;
  newProject(): void;
  openProjectManager(): void;
  runProject(): void;
  stopProject(): void;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

const MOD_ALIASES = new Set(['CTRL', 'CONTROL', 'CMD', 'META', 'COMMAND', 'MOD', 'CMDORCTRL', '⌘']);
const ALT_ALIASES = new Set(['ALT', 'OPTION', 'OPT']);
const SHIFT_ALIASES = new Set(['SHIFT']);

/** 快捷键字符串 → 规范和弦 'Mod(Alt)(Shift)+KEY'（统一大写） */
function normalizeShortcut(shortcut: string): string {
  let mod = false;
  let alt = false;
  let shift = false;
  const keys: string[] = [];
  for (const part of shortcut.split('+')) {
    const token = part.trim().toUpperCase();
    if (token.length === 0) continue;
    if (MOD_ALIASES.has(token)) mod = true;
    else if (ALT_ALIASES.has(token)) alt = true;
    else if (SHIFT_ALIASES.has(token)) shift = true;
    else keys.push(token);
  }
  const out: string[] = [];
  if (mod) out.push('Mod');
  if (alt) out.push('Alt');
  if (shift) out.push('Shift');
  out.push(...keys);
  return out.join('+');
}

/** 键盘事件 → 规范和弦（Ctrl 与 Cmd 等价为 Mod，跨平台一致） */
function chordOf(e: KeyboardEvent): string {
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('Mod');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  parts.push(e.key.toUpperCase());
  return parts.join('+');
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

const commands = new Map<string, EditorCommand>();

export const commandRegistry = {
  /** 同 id 重复注册视为更新（模块热重载场景） */
  register(cmd: EditorCommand): void {
    commands.set(cmd.id, cmd);
  },

  unregister(id: string): void {
    commands.delete(id);
  },

  get(id: string): EditorCommand | undefined {
    return commands.get(id);
  },

  list(): EditorCommand[] {
    return [...commands.values()];
  },

  /** 执行命令；任何异常转为错误 toast，绝不冒泡 */
  async execute(id: string, arg?: unknown): Promise<void> {
    const cmd = commands.get(id);
    if (!cmd) {
      useUiStore.getState().pushToast(`未知命令：${id}`, 'error');
      return;
    }
    try {
      await cmd.run(arg);
    } catch (err) {
      useUiStore.getState().pushToast(`命令「${cmd.title}」执行失败：${errorMessage(err)}`, 'error');
    }
  },

  /**
   * 键盘分发：命中已注册命令的快捷键（允许 keymapOverrides 覆盖）则执行并返回 true。
   * 无修饰键的组合不抢占文本输入控件的普通键入（Ctrl/Cmd/Alt 组合不受此限）。
   */
  handleKeydown(e: KeyboardEvent): boolean {
    if (!e.ctrlKey && !e.metaKey && !e.altKey && isEditableTarget(e.target)) return false;
    const overrides = useUiStore.getState().settings.keymapOverrides;
    const chord = chordOf(e);
    for (const cmd of commands.values()) {
      const shortcut = overrides[cmd.id] ?? cmd.shortcut;
      if (!shortcut) continue;
      if (normalizeShortcut(shortcut) === chord) {
        e.preventDefault();
        void commandRegistry.execute(cmd.id);
        return true;
      }
    }
    return false;
  },
};

/** 内置命令集（undo/redo 直接走 project-store；其余由 apps 注入行为） */
export function registerCoreCommands(deps: CoreCommandDeps): void {
  commandRegistry.register({
    id: 'project.undo',
    title: '撤销',
    shortcut: 'Mod+Z',
    run: () => {
      projectActions.undo();
    },
  });
  commandRegistry.register({
    id: 'project.redo',
    title: '重做',
    shortcut: 'Mod+Shift+Z',
    run: () => {
      projectActions.redo();
    },
  });
  commandRegistry.register({
    id: 'project.save',
    title: '保存项目',
    shortcut: 'Mod+S',
    run: () => deps.saveProject(),
  });
  commandRegistry.register({
    id: 'project.export',
    title: '导出项目',
    shortcut: 'Mod+Shift+E',
    run: () => deps.exportProject(),
  });
  commandRegistry.register({
    id: 'project.new',
    title: '新建项目',
    run: () => deps.newProject(),
  });
  commandRegistry.register({
    id: 'project.openManager',
    title: '打开项目管理器',
    shortcut: 'Mod+O',
    run: () => deps.openProjectManager(),
  });
  commandRegistry.register({
    id: 'project.run',
    title: '运行项目',
    shortcut: 'Mod+Enter',
    run: () => deps.runProject(),
  });
  commandRegistry.register({
    id: 'project.stop',
    title: '停止项目',
    shortcut: 'Mod+.',
    run: () => deps.stopProject(),
  });
}

/**
 * 把统一注册表中的 'command' 贡献同步进命令中心（含贡献变化时的增删同步）。
 * 返回反同步函数：调用后移除由本函数注册的全部命令并退订事件。
 */
export function syncCommandContributions(hub: RegistryHub): () => void {
  const owned = new Set<string>();
  const sync = (): void => {
    const current = hub.modules.getContributions('command');
    const currentIds = new Set(current.map((c) => c.id));
    // 贡献被移除（模块卸载）→ 同步注销命令
    for (const id of [...owned]) {
      if (!currentIds.has(id)) {
        commandRegistry.unregister(id);
        owned.delete(id);
      }
    }
    for (const c of current) {
      commandRegistry.register({
        id: c.id,
        title: c.title,
        shortcut: c.shortcut,
        run: () => c.handler(),
      });
      owned.add(c.id);
    }
  };
  const off = hub.modules.bus.on('contribution:changed', (payload) => {
    if (payload.kind === 'command') sync();
  });
  sync();
  return () => {
    off();
    for (const id of owned) commandRegistry.unregister(id);
    owned.clear();
  };
}
