/**
 * 屏幕虚拟按键条（触屏优先，悬浮可收起）：
 * 撤销/重做（命令）、Shift/Ctrl/Alt 按住态（供 commandRegistry.handleKeydown 组合，
 * 经 getVirtualModifiers() 读取）、方向键（向聚焦元素派发合成 keydown/keyup）。
 */
import { useEffect, useState } from 'react';
import { commandRegistry } from '@failfish-studio/editor';
import { cx, IconButton } from '@failfish-studio/ui';

interface ModifierState {
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
}

/** 模块级修饰键状态（全局唯一，供 App 的快捷键分发合成事件用） */
const virtualModifiers: ModifierState = { ctrl: false, alt: false, shift: false };

export function getVirtualModifiers(): Readonly<ModifierState> {
  return { ...virtualModifiers };
}

function dispatchKey(key: string): void {
  const target = document.activeElement ?? document.body;
  for (const type of ['keydown', 'keyup'] as const) {
    target.dispatchEvent(
      new KeyboardEvent(type, { key, bubbles: true, cancelable: true }),
    );
  }
}

export function VirtualKeys() {
  const [collapsed, setCollapsed] = useState(false);
  const [mods, setMods] = useState<ModifierState>({ ...virtualModifiers });

  const setMod = (key: keyof ModifierState, on: boolean): void => {
    virtualModifiers[key] = on;
    setMods({ ...virtualModifiers });
  };

  const clearMods = (): void => {
    virtualModifiers.ctrl = false;
    virtualModifiers.alt = false;
    virtualModifiers.shift = false;
    setMods({ ...virtualModifiers });
  };

  // 失焦/隐藏时释放按住的修饰键，避免粘滞
  useEffect(() => {
    const onWindowBlur = (): void => clearMods();
    window.addEventListener('blur', onWindowBlur);
    return () => {
      window.removeEventListener('blur', onWindowBlur);
      clearMods();
    };
  }, []);

  if (collapsed) {
    return (
      <div className="ff-vkeys ff-vkeys--collapsed">
        <IconButton icon="chevronDown" label="展开按键条" onClick={() => setCollapsed(false)} />
      </div>
    );
  }

  const modifierBtn = (key: keyof ModifierState, label: string): React.ReactNode => (
    <button
      type="button"
      className={cx('ff-vkeys__key', mods[key] && 'ff-vkeys__key--held')}
      aria-pressed={mods[key]}
      onClick={() => setMod(key, !mods[key])}
    >
      {label}
    </button>
  );

  return (
    <div className="ff-vkeys" role="toolbar" aria-label="虚拟按键条">
      <IconButton icon="undo" label="撤销" onClick={() => void commandRegistry.execute('project.undo')} />
      <IconButton icon="redo" label="重做" onClick={() => void commandRegistry.execute('project.redo')} />
      <span className="ff-vkeys__sep" aria-hidden="true" />
      {modifierBtn('shift', 'Shift')}
      {modifierBtn('ctrl', 'Ctrl')}
      {modifierBtn('alt', 'Alt')}
      <span className="ff-vkeys__sep" aria-hidden="true" />
      <button type="button" className="ff-vkeys__key" aria-label="左方向键" onClick={() => dispatchKey('ArrowLeft')}>
        ←
      </button>
      <button type="button" className="ff-vkeys__key" aria-label="上方向键" onClick={() => dispatchKey('ArrowUp')}>
        ↑
      </button>
      <button type="button" className="ff-vkeys__key" aria-label="下方向键" onClick={() => dispatchKey('ArrowDown')}>
        ↓
      </button>
      <button type="button" className="ff-vkeys__key" aria-label="右方向键" onClick={() => dispatchKey('ArrowRight')}>
        →
      </button>
      <span className="ff-vkeys__spacer" aria-hidden="true" />
      <IconButton icon="close" label="收起按键条" onClick={() => setCollapsed(true)} />
    </div>
  );
}
