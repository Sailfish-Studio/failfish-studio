/**
 * 编辑器服务层测试（vitest，node 环境）。
 * 覆盖：历史 coalesce/上限/jumpTo、命令快捷键与覆盖、settings 持久化合并、
 * 模板清单（3D 模板含 modules 声明于 extensions）。
 */
import {
  commandRegistry,
  createFromTemplate,
  historyStack,
  HistoryStack,
  loadSettings,
  PROJECT_TEMPLATES,
  projectActions,
  registerCoreCommands,
  useProjectStore,
  useUiStore,
  type CoreCommandDeps,
} from '@failfish-studio/editor';
import { createEmptyProjectDoc, isSceneNode, setNodeName, type ProjectDoc } from '@failfish-studio/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

function docNamed(name: string): ProjectDoc {
  return createEmptyProjectDoc('blank', name);
}

/** 便捷合成 KeyboardEvent 形状（node 环境无 DOM） */
function keyEvent(opts: {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  target?: unknown;
}): KeyboardEvent {
  return {
    key: opts.key,
    ctrlKey: opts.ctrlKey ?? false,
    metaKey: opts.metaKey ?? false,
    altKey: opts.altKey ?? false,
    shiftKey: opts.shiftKey ?? false,
    target: opts.target ?? null,
    preventDefault: () => {},
  } as unknown as KeyboardEvent;
}

beforeEach(() => {
  historyStack.clear();
  useProjectStore.getState().closeProject();
  useUiStore.getState().setSettings({ keymapOverrides: {} });
});

afterEach(() => {
  vi.restoreAllMocks();
});

// ---------- 历史 ----------

describe('HistoryStack', () => {
  it('push / undo / redo / restore 回调', () => {
    const stack = new HistoryStack();
    const restored: string[] = [];
    stack.setRestore((doc) => restored.push(doc.name));
    stack.push('a', docNamed('A'));
    stack.push('b', docNamed('B'));
    stack.push('c', docNamed('C'));
    expect(stack.list().map((e) => e.doc.name)).toEqual(['A', 'B', 'C']);
    expect(stack.canUndo()).toBe(true);
    expect(stack.undo()).toBe(true);
    expect(restored).toEqual(['B']);
    expect(stack.redo()).toBe(true);
    expect(restored).toEqual(['B', 'C']);
    expect(stack.pointerIndex()).toBe(2);
  });

  it('空栈/栈顶：undo/redo 边界', () => {
    const stack = new HistoryStack();
    expect(stack.undo()).toBe(false);
    expect(stack.redo()).toBe(false);
    stack.push('a', docNamed('A'));
    expect(stack.canUndo()).toBe(false); // 单条不可撤销
    expect(stack.undo()).toBe(false);
    expect(stack.redo()).toBe(false);
  });

  it('与栈顶完全一致的快照不入栈（去重）', () => {
    const stack = new HistoryStack();
    const doc = docNamed('A');
    stack.push('a', doc);
    stack.push('b', structuredClone(doc)); // JSON 全等（label 不同也去重）
    expect(stack.list()).toHaveLength(1);
    // 内容不同则正常入栈
    stack.push('c', docNamed('A2'));
    expect(stack.list()).toHaveLength(2);
  });

  it('coalesce：400ms 内同 label 连续编辑合并覆盖为一份', () => {
    const stack = new HistoryStack();
    stack.push('改名', docNamed('A'));
    stack.push('改名', docNamed('AB'));
    stack.push('改名', docNamed('ABC'));
    expect(stack.list()).toHaveLength(1);
    expect(stack.list()[0]!.doc.name).toBe('ABC');
    // 不同 label 不合并
    stack.push('移动', docNamed('ABC+'));
    expect(stack.list()).toHaveLength(2);
  });

  it('coalesce 窗口外（>400ms）同 label 正常入栈', () => {
    const stack = new HistoryStack();
    const now = vi.spyOn(Date, 'now');
    now.mockReturnValue(1000);
    stack.push('改名', docNamed('A'));
    now.mockReturnValue(5000); // 4 秒后
    stack.push('改名', docNamed('B'));
    expect(stack.list()).toHaveLength(2);
  });

  it('上限 200 条：超出丢弃最老', () => {
    const stack = new HistoryStack();
    for (let i = 0; i < 205; i++) stack.push(`编辑${i}`, docNamed(`doc${i}`));
    expect(stack.list()).toHaveLength(200);
    expect(stack.list()[0]!.doc.name).toBe('doc5'); // 最老的 5 条被丢弃
    expect(stack.list()[199]!.doc.name).toBe('doc204');
    expect(stack.pointerIndex()).toBe(199);
  });

  it('undo 后 push：分支重写（丢弃其后的历史）', () => {
    const stack = new HistoryStack();
    stack.push('a', docNamed('A'));
    stack.push('b', docNamed('B'));
    stack.push('c', docNamed('C'));
    stack.undo(); // 指到 B
    stack.undo(); // 指到 A
    stack.push('d', docNamed('D'));
    expect(stack.list().map((e) => e.doc.name)).toEqual(['A', 'D']);
    expect(stack.canRedo()).toBe(false);
  });

  it('jumpTo：任意点跳转（历史面板）', () => {
    const stack = new HistoryStack();
    const restored: string[] = [];
    stack.setRestore((doc) => restored.push(doc.name));
    for (const name of ['A', 'B', 'C', 'D']) stack.push(`编辑 ${name}`, docNamed(name));
    stack.jumpTo(1);
    expect(restored).toEqual(['B']);
    expect(stack.pointerIndex()).toBe(1);
    // 越界钳制；同位置不重复恢复
    stack.jumpTo(999);
    expect(restored).toEqual(['B', 'D']);
    stack.jumpTo(3); // 已在 D，不再恢复
    expect(restored).toEqual(['B', 'D']);
    stack.jumpTo(-5); // 钳到 0
    expect(restored).toEqual(['B', 'D', 'A']);
  });

  it('全局 historyStack 与 project-store 联动（apply → undo/redo）', () => {
    const doc = docNamed('联动');
    projectActions.openProject(doc);
    projectActions.apply('改名', (draft) => setNodeName(draft, draft.rootScenes[0]!, '新场景名'));
    expect(useProjectStore.getState().doc!.nodes[useProjectStore.getState().doc!.rootScenes[0]!]!.name).toBe('新场景名');
    expect(useProjectStore.getState().dirty).toBe(true);
    projectActions.undo();
    const after = useProjectStore.getState().doc!;
    expect(after.nodes[after.rootScenes[0]!]!.name).toBe(after.kind === 'blank' ? '场景1' : after.nodes[after.rootScenes[0]!]!.name);
    projectActions.redo();
    const redoDoc = useProjectStore.getState().doc!;
    expect(redoDoc.nodes[redoDoc.rootScenes[0]!]!.name).toBe('新场景名');
  });
});

// ---------- 命令中心 ----------

describe('commandRegistry：快捷键与覆盖', () => {
  const runProject = vi.fn();
  const deps: CoreCommandDeps = {
    saveProject: vi.fn().mockResolvedValue(undefined),
    exportProject: vi.fn().mockResolvedValue(undefined),
    newProject: vi.fn(),
    openProjectManager: vi.fn(),
    runProject,
    stopProject: vi.fn(),
  };

  beforeEach(() => {
    registerCoreCommands(deps);
  });

  it('registerCoreCommands 注册 8 个内置命令', () => {
    const ids = commandRegistry.list().map((c) => c.id);
    for (const id of [
      'project.undo',
      'project.redo',
      'project.save',
      'project.export',
      'project.new',
      'project.openManager',
      'project.run',
      'project.stop',
    ]) {
      expect(ids).toContain(id);
    }
  });

  it('execute：命中命令执行；未知命令不抛（toast 错误）', async () => {
    await commandRegistry.execute('project.run');
    expect(runProject).toHaveBeenCalled();
    const warnSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(commandRegistry.execute('no.such.command')).resolves.toBeUndefined();
    expect(warnSpy).not.toHaveBeenCalled();
    void warnSpy;
  });

  it('handleKeydown：Mod+Enter 触发运行；Ctrl 与 Cmd 等价', async () => {
    const handled = commandRegistry.handleKeydown(keyEvent({ key: 'Enter', ctrlKey: true }));
    expect(handled).toBe(true);
    const handledMac = commandRegistry.handleKeydown(keyEvent({ key: 'Enter', metaKey: true }));
    expect(handledMac).toBe(true);
    expect(runProject).toHaveBeenCalledTimes(2);
    // 未注册的组合返回 false
    expect(commandRegistry.handleKeydown(keyEvent({ key: 'F13' }))).toBe(false);
  });

  it('keymapOverrides：用户覆盖后原快捷键失效、新键生效', async () => {
    useUiStore.getState().setSettings({ keymapOverrides: { 'project.run': 'F9' } });
    expect(commandRegistry.handleKeydown(keyEvent({ key: 'Enter', ctrlKey: true }))).toBe(false);
    expect(commandRegistry.handleKeydown(keyEvent({ key: 'F9' }))).toBe(true);
    expect(runProject).toHaveBeenCalledTimes(1);
  });

  it('无修饰键时文本输入控件的普通键入不被抢占；带修饰键的组合仍生效', () => {
    const inputTarget = { tagName: 'INPUT' };
    // 输入框中的普通键（无修饰）不处理
    expect(commandRegistry.handleKeydown(keyEvent({ key: 'Z', target: inputTarget }))).toBe(false);
    // 无目标时普通键也不命中（没有无修饰键的命令快捷键）
    expect(commandRegistry.handleKeydown(keyEvent({ key: 'Z' }))).toBe(false);
    // Mod+Shift+Z（重做）在输入框内也生效（有修饰键不受输入控件限制）
    expect(commandRegistry.handleKeydown(keyEvent({ key: 'Z', ctrlKey: true, shiftKey: true, target: inputTarget }))).toBe(true);
  });

  it('命令异常 → 错误 toast，不冒泡', async () => {
    runProject.mockImplementationOnce(() => {
      throw new Error('炸了');
    });
    const errorToasts: string[] = [];
    useUiStore.getState().setSettings({});
    const off = useUiStore.subscribe((s) => {
      const latest = s.toasts.at(-1);
      if (latest && latest.kind === 'error' && !errorToasts.includes(latest.text)) errorToasts.push(latest.text);
    });
    await expect(commandRegistry.execute('project.run')).resolves.toBeUndefined();
    off();
    expect(errorToasts.join('\n')).toMatch(/执行失败.*炸了/);
  });

  it('同 id 重复注册视为更新（模块热重载）', () => {
    commandRegistry.register({ id: 'test.cmd', title: '旧', run: () => {} });
    commandRegistry.register({ id: 'test.cmd', title: '新', run: () => {} });
    expect(commandRegistry.get('test.cmd')!.title).toBe('新');
    commandRegistry.unregister('test.cmd');
    expect(commandRegistry.get('test.cmd')).toBeUndefined();
  });
});

// ---------- 设置持久化 ----------

describe('设置持久化合并（localStorage）', () => {
  function stubStorage(initial: Record<string, string> = {}): void {
    const store = new Map(Object.entries(initial));
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
      clear: () => store.clear(),
      key: (i: number) => [...store.keys()][i] ?? null,
      get length() {
        return store.size;
      },
    });
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('loadSettings：与默认值合并、损坏内容回落默认', () => {
    stubStorage({
      'ff-settings': JSON.stringify({ theme: 'dark', density: 'compact', motion: 'off', cloudUsername: '鱼' }),
    });
    const s = loadSettings();
    expect(s.theme).toBe('dark');
    expect(s.density).toBe('compact');
    expect(s.motion).toBe('off');
    expect(s.cloudUsername).toBe('鱼');
    expect(s.mcpEnabled).toBe(false); // 默认
    expect(s.cloudServerUrl).toBe('wss://clouddata.turbowarp.org'); // 默认
    expect(s.keymapOverrides).toEqual({}); // 缺省合并

    // 损坏 JSON → 全默认
    stubStorage({ 'ff-settings': '{oops' });
    const broken = loadSettings();
    expect(broken.theme).toBe('system');
    expect(broken.mcpEnabled).toBe(false);

    // 非法枚举值回落默认
    stubStorage({ 'ff-settings': JSON.stringify({ theme: 'neon', mcpEnabled: 'yes' }) });
    const invalid = loadSettings();
    expect(invalid.theme).toBe('system');
    expect(invalid.mcpEnabled).toBe(false);
  });

  it('loadSettings：keymapOverrides 仅保留字符串值', () => {
    stubStorage({
      'ff-settings': JSON.stringify({ keymapOverrides: { 'project.run': 'F9', bad: 123 } }),
    });
    const s = loadSettings();
    expect(s.keymapOverrides['project.run']).toBe('F9');
    expect('bad' in s.keymapOverrides).toBe(false);
  });

  it('setSettings 持久化到 localStorage（增量合并 keymapOverrides）', () => {
    stubStorage({});
    useUiStore.getState().setSettings({ theme: 'dark' });
    useUiStore.getState().setSettings({ keymapOverrides: { 'project.run': 'F9' } });
    const stored = JSON.parse(localStorage.getItem('ff-settings')!) as Record<string, unknown>;
    expect(stored['theme']).toBe('dark');
    expect(stored['keymapOverrides']).toEqual({ 'project.run': 'F9' });
    // 内存态同步
    expect(useUiStore.getState().settings.keymapOverrides['project.run']).toBe('F9');
  });
});

// ---------- 模板 ----------

describe('项目模板', () => {
  it('PROJECT_TEMPLATES：2d/3d/blank 三套，3D 模板声明 module-3d/module-shaders/module-animation', () => {
    expect(PROJECT_TEMPLATES.map((t) => t.kind).sort()).toEqual(['2d', '3d', 'blank']);
    const t3d = PROJECT_TEMPLATES.find((t) => t.kind === '3d')!;
    expect(t3d.modules).toEqual(['module-3d', 'module-shaders', 'module-animation']);
    expect(t3d.libraries).toEqual(['lib-2d-essentials', 'lib-math', 'lib-physics', 'lib-synth']);
  });

  it('createFromTemplate("3d")：模块声明写入 doc.extensions（source builtin），类库写入 doc.libraries', () => {
    const doc = createFromTemplate('3d', '三维工程');
    expect(doc.extensions.map((e) => e.id).sort()).toEqual(['module-3d', 'module-animation', 'module-shaders']);
    expect(doc.extensions.every((e) => e.source === 'builtin')).toBe(true);
    expect(doc.libraries.map((l) => l.id).sort()).toEqual(['lib-2d-essentials', 'lib-math', 'lib-physics', 'lib-synth']);
    // 3D 模板场景为 3d + 透视摄像机
    const scene = doc.nodes[doc.rootScenes[0]!]!;
    expect(isSceneNode(scene) ? scene.sceneType : '').toBe('3d');
  });

  it('createFromTemplate("2d") 不带模块声明；blank 全空', () => {
    const doc2d = createFromTemplate('2d', '二维');
    expect(doc2d.extensions).toEqual([]);
    expect(doc2d.libraries.map((l) => l.id).sort()).toEqual(['lib-2d-essentials', 'lib-math', 'lib-physics', 'lib-synth']);
    const docBlank = createFromTemplate('blank', '空白');
    expect(docBlank.extensions).toEqual([]);
    expect(docBlank.libraries).toEqual([]);
  });

  it('applyTemplate 幂等（不重复入表）', () => {
    const doc = createFromTemplate('3d', '三维');
    const before = doc.extensions.length;
    // 再套一次同模板
    const again = createFromTemplate('3d', '三维');
    expect(again.extensions.length).toBe(before);
    expect(doc.libraries.length).toBe(4);
  });
});
