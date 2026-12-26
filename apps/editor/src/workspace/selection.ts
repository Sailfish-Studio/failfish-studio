/**
 * 工作区积木选中的模块级轻量 store（project-store 只有节点/脚本级选区，
 * 块级选中由工作区本地维护；命令系统经此读取）。
 */
type Listener = () => void;

const listeners = new Set<Listener>();
let blockId: string | null = null;

function notify(): void {
  for (const l of [...listeners]) {
    try {
      l();
    } catch {
      // 单个监听器异常不影响其余
    }
  }
}

export const blockSelection = {
  get(): string | null {
    return blockId;
  },
  set(id: string | null): void {
    if (blockId === id) return;
    blockId = id;
    notify();
  },
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};
