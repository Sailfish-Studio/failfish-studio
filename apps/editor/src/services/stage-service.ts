/**
 * 舞台服务：运行时积木（如「将背景设为 …」）经 vm.services.get('stage') 访问。
 *
 * - 背景色 override 不写回工程文档（避免污染撤销历史与脏标记）：
 *   editor-runtime 在每帧渲染用的派生文档中把它合并进 entryScene.background，
 *   StagePanel 无需额外处理即可看到效果（见 runtime/editor-runtime.ts）。
 * - 网格开关直接作用于 SceneRuntime.showGrid。
 * - pointer 状态由 InputTracker 回调维护，供「鼠标 x/y」类积木读取。
 */
export interface PointerState {
  x: number;
  y: number;
  down: boolean;
}

export interface StageService {
  /** null = 恢复文档背景 */
  setBackdropColor(color: string | null): void;
  readonly backdropOverride: string | null;
  setShowGrid(visible: boolean): void;
  readonly showGrid: boolean;
  /** 舞台世界坐标下的指针状态（中心原点，+y 向上） */
  readonly pointer: Readonly<PointerState>;
  /** 最近一次按下命中的目标 id（本体=节点 id；克隆=克隆目标 id） */
  lastHitTargetId: string | null;
  subscribe(listener: () => void): () => void;
}

export function createStageService(): StageService {
  const listeners = new Set<() => void>();
  let backdrop: string | null = null;
  let grid = false;
  const pointer: PointerState = { x: 0, y: 0, down: false };
  const notify = (): void => {
    for (const l of [...listeners]) {
      try {
        l();
      } catch {
        // 单个监听器异常不影响其余
      }
    }
  };
  return {
    setBackdropColor(color) {
      backdrop = color;
      notify();
    },
    get backdropOverride() {
      return backdrop;
    },
    setShowGrid(visible) {
      grid = visible;
      notify();
    },
    get showGrid() {
      return grid;
    },
    pointer,
    lastHitTargetId: null,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
