/**
 * 摄像机管理器：每帧把 doc.activeCameras 与场景内的 CameraNode 解析为视图快照。
 *
 * - 视图维度由场景类型决定：sceneType '2d' → view2d；'3d' → view3d；'ui' → 固定 UI_OVERLAY_VIEW。
 *   （CameraNode.cameraType 的贡献只影响编辑器 UI 与默认参数，不影响运行时维度选择。）
 * - 2D：followTarget 解析为 targets 中 id 匹配的（非克隆）target，做指数平滑跟随 + bounds 钳制；
 *   平滑状态按摄像机节点 id 跨帧保序。
 * - 3D：直接由 props 生成视图（v1 不做 3D 跟随）。
 * - 场景内其余摄像机进入 pip 数组（画中画），渲染层用独立小视口呈现
 *   （PiP 视口本身使用 UI_OVERLAY_VIEW 坐标，不随主摄像机缩放）。
 * - 无激活摄像机时回退默认视图：2D 中心 (0,0) zoom 1；3D eye [0,5,10] 朝向原点。
 */
import {
  isCameraNode,
  isSceneNode,
  type CameraNode,
  type ProjectDoc,
  type ProjectNode,
  type SceneNode,
  type TargetApi,
} from '@failfish-studio/core';
import { Camera2D, type CameraView2D } from './camera-2d';
import { Camera3D, type CameraView3D } from './camera-3d';
import { childNodesByParent } from '../render/scene-props';

/** 画中画摄像机视图 */
export interface PiPCameraView {
  name: string;
  view2d?: CameraView2D;
  view3d?: CameraView3D;
}

/** 一个场景的摄像机视图集合 */
export interface SceneCameras {
  view2d?: CameraView2D;
  view3d?: CameraView3D;
  pip: PiPCameraView[];
}

/**
 * UI 覆盖层（说/想气泡、画中画视口等）使用的固定正交视图：
 * 中心原点、无旋转、zoom 1 —— 不随主摄像机平移缩放。
 */
export const UI_OVERLAY_VIEW: Readonly<CameraView2D> = { x: 0, y: 0, zoom: 1, rotation: 0 };

/** 默认 3D 视图：eye [0,5,10]，朝向原点 */
const DEFAULT_3D_VIEW = (): CameraView3D => ({
  eye: [0, 5, 10],
  yaw: 0,
  pitch: -Math.atan2(5, 10),
  fov: 60,
  near: 0.1,
  far: 1000,
  ortho: false,
  orthoSize: 10,
});

export class CameraManager {
  /** 摄像机节点 id → 上一帧平滑结果（保证指数平滑跨帧连续） */
  private last2D = new Map<string, CameraView2D>();

  /** 计算所有场景的当前摄像机视图。dtMs 为距上一帧的毫秒数。 */
  update(doc: ProjectDoc, targets: readonly TargetApi[], dtMs: number): Map<string, SceneCameras> {
    const out = new Map<string, SceneCameras>();
    const stageW = doc.settings.stageWidth;
    const stageH = doc.settings.stageHeight;
    for (const node of Object.values(doc.nodes)) {
      if (!isSceneNode(node)) continue;
      const activeId = doc.activeCameras[node.id] ?? null;
      const activeNode: ProjectNode | undefined = activeId !== null ? doc.nodes[activeId] : undefined;
      const active = activeNode !== undefined && isCameraNode(activeNode) ? activeNode : null;

      let view2d: CameraView2D | undefined;
      if (node.sceneType === '2d') view2d = this.view2DFor(active, stageW, stageH, targets, dtMs);
      else if (node.sceneType === 'ui') view2d = { ...UI_OVERLAY_VIEW };

      const view3d = node.sceneType === '3d' ? this.view3DFor(active) : undefined;

      const pip: PiPCameraView[] = [];
      for (const cam of this.collectCameras(doc, node, activeId)) {
        const entry: PiPCameraView = { name: cam.name };
        if (node.sceneType === '2d') entry.view2d = this.view2DFor(cam, stageW, stageH, targets, dtMs);
        else if (node.sceneType === '3d') entry.view3d = this.view3DFor(cam);
        pip.push(entry);
      }
      out.set(node.id, { view2d, view3d, pip });
    }
    return out;
  }

  private view2DFor(
    cam: CameraNode | null,
    stageW: number,
    stageH: number,
    targets: readonly TargetApi[],
    dtMs: number,
  ): CameraView2D {
    if (cam === null) return { ...Camera2D.DEFAULT_VIEW };
    const base = Camera2D.fromProps(cam.props, stageW, stageH);
    const followId = cam.props.followTarget;
    if (followId === null) {
      // 不跟随：直接采用属性视图，并重置平滑基准（重新启用跟随时从这里出发）
      this.last2D.set(cam.id, base);
      return base;
    }
    const target = targets.find((t) => t.id === followId && !t.isClone) ?? null;
    if (target === null) {
      // 跟随目标不存在（未物化/已删除）：回退属性视图
      this.last2D.set(cam.id, base);
      return base;
    }
    const view = Camera2D.follow(
      { x: target.x, y: target.y },
      this.last2D.get(cam.id) ?? base,
      cam.props.followSmoothing,
      dtMs,
      cam.props.bounds,
    );
    this.last2D.set(cam.id, view);
    return view;
  }

  private view3DFor(cam: CameraNode | null): CameraView3D {
    return cam === null ? DEFAULT_3D_VIEW() : Camera3D.fromProps(cam.props);
  }

  /** 场景后代中的全部摄像机（按 parentId 层级；不进入嵌套场景），排除激活摄像机。 */
  private collectCameras(doc: ProjectDoc, scene: SceneNode, excludeId: string | null): CameraNode[] {
    const out: CameraNode[] = [];
    const index = childNodesByParent(doc);
    const stack: ProjectNode[] = [...(index.get(scene.id) ?? [])];
    const guard = new Set<string>([scene.id]);
    while (stack.length > 0) {
      const node = stack.pop();
      if (node === undefined || guard.has(node.id)) continue;
      guard.add(node.id);
      if (isSceneNode(node)) continue; // 嵌套场景内的摄像机属于那个场景
      if (isCameraNode(node) && node.id !== excludeId) out.push(node);
      const children = index.get(node.id);
      if (children !== undefined) stack.push(...children);
    }
    return out;
  }
}
