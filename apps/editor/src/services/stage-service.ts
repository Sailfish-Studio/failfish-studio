/**
 * 舞台服务：运行时积木（如「将背景设为 …」）经 vm.services.get('stage') 访问。
 *
 * - 背景色 override 不写回工程文档（避免污染撤销历史与脏标记）：
 *   editor-runtime 在每帧渲染用的派生文档中把它合并进 entryScene.background，
 *   StagePanel 无需额外处理即可看到效果（见 runtime/editor-runtime.ts）。
 * - 网格开关直接作用于 SceneRuntime.showGrid。
 * - pointer 状态由 InputTracker 回调维护，供「鼠标 x/y」类积木读取。
 * - getCostumeSize / costumeName / getBackdropColor 为类库（lib-2d-essentials）
 *   的 StageService 契约实现，经 createStageService(getDoc) 提供文档访问。
 */
import { isObjectNode, isSceneNode, type ProjectDoc } from '@failfish-studio/core';
export interface PointerState {
  x: number;
  y: number;
  down: boolean;
}

export interface StageService {
  /** null = 恢复文档背景 */
  setBackdropColor(color: string | null): void;
  readonly backdropOverride: string | null;
  getBackdropColor(): string;
  /** 造型显示尺寸（世界单位，含缩放与大小百分比）；供「碰到边缘就反弹」计算边缘 */
  getCostumeSize(target: { id: string; scaleX: number; scaleY: number; size: number; costumeIndex?: number }): { width: number; height: number };
  /** 造型名（index 缺省=当前造型）；越界返回 undefined（类库块探测名单用） */
  costumeName(target: { id: string; costumeIndex: number }, index?: number): string | undefined;
  setShowGrid(visible: boolean): void;
  readonly showGrid: boolean;
  /** 舞台世界坐标下的指针状态（中心原点，+y 向上） */
  readonly pointer: PointerState;
  /** 最近一次按下命中的目标 id（本体=节点 id；克隆=克隆目标 id） */
  lastHitTargetId: string | null;
  subscribe(listener: () => void): () => void;
}

export function createStageService(getDoc: () => ProjectDoc | null = () => null): StageService {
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
  const objectOf = (target: { id: string }): import('@failfish-studio/core').ObjectNode | null => {
    const doc = getDoc();
    const node = doc?.nodes[target.id];
    return node !== undefined && isObjectNode(node) ? node : null;
  };
  return {
    setBackdropColor(color) {
      backdrop = color;
      notify();
    },
    get backdropOverride() {
      return backdrop;
    },
    getBackdropColor() {
      if (backdrop !== null) return backdrop;
      const doc = getDoc();
      const sceneId = doc?.entrySceneId ?? doc?.rootScenes[0] ?? null;
      const scene = sceneId === null ? undefined : doc?.nodes[sceneId];
      if (scene !== undefined && isSceneNode(scene) && scene.background.kind === 'color' && scene.background.color !== undefined) {
        return scene.background.color;
      }
      return '#ffffff';
    },
    getCostumeSize(target: { id: string; scaleX: number; scaleY: number; size: number; costumeIndex?: number }) {
      const node = objectOf(target);
      if (node === null || node.costumes.length === 0) return { width: 80, height: 80 };
      const costume = node.costumes[Math.min(Math.max(target.costumeIndex ?? 0, 0), node.costumes.length - 1)]!;
      const scale = (target.size ?? 100) / 100;
      return {
        width: costume.width * (target.scaleX ?? 1) * scale,
        height: costume.height * (target.scaleY ?? 1) * scale,
      };
    },
    costumeName(target, index) {
      const node = objectOf(target);
      if (node === null) return undefined;
      const i = index ?? target.costumeIndex;
      const costume = node.costumes[i];
      return costume === undefined ? undefined : costume.name;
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
