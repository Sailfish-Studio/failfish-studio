/**
 * 摄像机 gizmo 逻辑层：选中摄像机的派生信息、舞台视图解析、投影几何与命令注册。
 *
 * - deriveCameraGizmo：选中节点 → 所属场景（sceneOf）/ 同场景摄像机序列（childrenOf
 *   深度遍历，不进入嵌套场景，与 engine CameraManager.collectCameras 同语义）/
 *   是否该场景的激活摄像机。
 * - resolveStageView：舞台正在显示的 2D 视图 = 入口场景（entrySceneId ?? rootScenes[0]）
 *   的激活摄像机（Camera2D.fromProps；未运行时无跟随平滑，直接取属性视图）；
 *   UI 场景固定 UI_OVERLAY_VIEW；3D 场景无 2D 视图 → null（gizmo 只显示徽标不画框）。
 * - cameraFrameCorners：该摄像机可见世界范围的四角（zoom 越大视野越窄），由组件经
 *   Camera2D.worldToScreen 投影为取景框；坐标推导与 Camera2D.screenToWorld 互逆。
 * - 修改一律经 core mutations + projectStore.apply：拖动 '调整摄像机'
 *   （快照历史已有 400ms 同名合并）、微调 '微调摄像机'、切换 '切换摄像机'。
 * - registerCameraGizmo()：幂等——注入覆盖层样式 + 安装键盘微调 + 注册 'camera.nudge' 命令系
 *   （commandRegistry 直注；hub 'command' 贡献挂 module 'app-editor-panels'，
 *   命令面板可见；快捷键不占方向键——键盘微调由 gizmo 组件按显示条件挂接）。
 */
import type {
  CameraNode,
  CameraProps,
  ProjectDoc,
  SceneNode,
} from '@failfish-studio/core';
import { childrenOf, isCameraNode, isSceneNode, sceneOf, setActiveCamera, updateCameraProps } from '@failfish-studio/core';
import { Camera2D, UI_OVERLAY_VIEW, type CameraView2D } from '@failfish-studio/engine';
import { commandRegistry, projectActions, useProjectStore } from '@failfish-studio/editor';
import { getRuntime } from '../runtime/editor-runtime';
import { installGizmoStyles } from './gizmo-styles';

export const CAMERA_DRAG_LABEL = '调整摄像机';
export const CAMERA_NUDGE_LABEL = '微调摄像机';

/** 命令贡献挂载的模块（boot/register-editor-panels 注册的 app 层面板模块） */
export interface CameraGizmoInfo {
  readonly cameraId: string;
  readonly camera: CameraNode;
  readonly scene: SceneNode;
  /** 同场景全部摄像机（场景树文档序，含组内；不含嵌套场景） */
  readonly sceneCameras: readonly CameraNode[];
  /** 该摄像机是否为其所属场景的激活摄像机 */
  readonly isActiveOfScene: boolean;
}

/** 场景后代中的全部摄像机（按 parentId 层级深度优先；不进入嵌套场景）。 */
export function collectSceneCameras(doc: ProjectDoc, scene: SceneNode): CameraNode[] {
  const out: CameraNode[] = [];
  const walk = (parentId: string): void => {
    for (const child of childrenOf(doc, parentId)) {
      if (isSceneNode(child)) continue; // 嵌套场景内的摄像机属于那个场景
      if (isCameraNode(child)) out.push(child);
      walk(child.id);
    }
  };
  walk(scene.id);
  return out;
}

/** 选中节点为摄像机时的 gizmo 派生信息；否则 null。 */
export function deriveCameraGizmo(doc: ProjectDoc, cameraId: string): CameraGizmoInfo | null {
  const node = doc.nodes[cameraId];
  if (node === undefined || !isCameraNode(node)) return null;
  const scene = sceneOf(doc, cameraId);
  if (scene === null) return null;
  return {
    cameraId,
    camera: node,
    scene,
    sceneCameras: collectSceneCameras(doc, scene),
    isActiveOfScene: doc.activeCameras[scene.id] === cameraId,
  };
}

/** 舞台当前显示的 2D 视图；3D 入口场景（无 2D 视图）返回 null。 */
export function resolveStageView(doc: ProjectDoc): CameraView2D | null {
  const sceneId = doc.entrySceneId ?? doc.rootScenes[0] ?? null;
  if (sceneId === null) return null;
  const scene = doc.nodes[sceneId];
  if (scene === undefined || !isSceneNode(scene)) return null;
  if (scene.sceneType === '3d') return null;
  if (scene.sceneType === 'ui') return { ...UI_OVERLAY_VIEW };
  const activeId = doc.activeCameras[scene.id] ?? null;
  const active = activeId !== null ? doc.nodes[activeId] : undefined;
  if (active === undefined || !isCameraNode(active)) return { ...Camera2D.DEFAULT_VIEW };
  return Camera2D.fromProps(active.props, doc.settings.stageWidth, doc.settings.stageHeight);
}

/**
 * 摄像机可见世界范围的四角（世界坐标，逆时针）。
 * 摄像机自身画布的角 (±stageW/2zoom, ±stageH/2zoom)（y 向上）经
 * world = 中心 + (lx·cos + ly·sin, −lx·sin + ly·cos)（Camera2D.screenToWorld 的逆旋转）得到。
 */
export function cameraFrameCorners(
  camera: CameraNode,
  stageW: number,
  stageH: number,
): ReadonlyArray<{ x: number; y: number }> {
  const zoom = camera.props.zoom > 0 ? camera.props.zoom : 1;
  const rad = (camera.props.rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const lx = stageW / (2 * zoom);
  const ly = stageH / (2 * zoom);
  const cx = camera.props.x;
  const cy = camera.props.y;
  const locals = [
    { x: -lx, y: ly }, // 画布左上
    { x: lx, y: ly }, // 画布右上
    { x: lx, y: -ly }, // 画布右下
    { x: -lx, y: -ly }, // 画布左下
  ];
  return locals.map((p) => ({ x: cx + p.x * cos + p.y * sin, y: cy - p.x * sin + p.y * cos }));
}

/** gizmo 拖动：全部经 projectStore.apply('调整摄像机') + core updateCameraProps。 */
export function applyCameraDrag(cameraId: string, patch: Partial<CameraProps>): void {
  useProjectStore.getState().apply(CAMERA_DRAG_LABEL, (d) => {
    updateCameraProps(d, cameraId, patch);
  });
}

/** 方向键微调选中摄像机 x/y（世界轴；Shift=10 由调用方传入 step）。 */
export function nudgeCamera(cameraId: string, dx: number, dy: number): void {
  useProjectStore.getState().apply(CAMERA_NUDGE_LABEL, (d) => {
    const node = d.nodes[cameraId];
    if (node === undefined || !isCameraNode(node)) return;
    updateCameraProps(d, cameraId, { x: node.props.x + dx, y: node.props.y + dy });
  });
}

/** 同场景多摄像机循环切换：setActiveCamera + 选中切换后的摄像机。dir ±1。 */
export function switchSceneCamera(
  sceneId: string,
  fromCameraId: string,
  cameras: readonly CameraNode[],
  dir: 1 | -1,
): void {
  if (cameras.length < 2) return;
  const idx = cameras.findIndex((c) => c.id === fromCameraId);
  if (idx < 0) return;
  const next = cameras[(idx + dir + cameras.length) % cameras.length]!;
  useProjectStore.getState().apply('切换摄像机', (d) => {
    setActiveCamera(d, sceneId, next.id);
  });
  projectActions.selectNode(next.id);
}

/** 文本输入控件聚焦时不抢占键盘（与 commandRegistry 同一判定）。 */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

/**
 * 方向键微调的键盘挂接条件：焦点不在文本输入控件，也不在会用方向键的交互控件上
 * （按钮/链接/标签页/菜单项等——交给控件自身处理，如 Tabs 的 ←→ 切换）。
 */
export function shouldHandleArrowNudge(target: EventTarget | null): boolean {
  if (isEditableTarget(target)) return false;
  if (target instanceof HTMLElement) {
    const tag = target.tagName;
    if (tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY') return false;
    const role = target.getAttribute('role');
    if (role === 'tab' || role === 'tablist' || role === 'menuitem' || role === 'option' || role === 'treeitem') {
      return false;
    }
  }
  return true;
}

// ---------- 命令注册 ----------

interface NudgeArg {
  dx?: number;
  dy?: number;
  step?: number;
}

function readNudgeArg(arg: unknown): NudgeArg {
  if (typeof arg !== 'object' || arg === null) return {};
  const a = arg as Record<string, unknown>;
  const out: NudgeArg = {};
  if (typeof a.dx === 'number' && Number.isFinite(a.dx)) out.dx = a.dx;
  if (typeof a.dy === 'number' && Number.isFinite(a.dy)) out.dy = a.dy;
  if (typeof a.step === 'number' && Number.isFinite(a.step) && a.step > 0) out.step = a.step;
  return out;
}

let registered = false;

function arrowNudgeCommand(key: string): string | null {
  switch (key) {
    case 'ArrowUp':
      return 'camera.nudge.up';
    case 'ArrowDown':
      return 'camera.nudge.down';
    case 'ArrowLeft':
      return 'camera.nudge.left';
    case 'ArrowRight':
      return 'camera.nudge.right';
    default:
      return null;
  }
}

/**
 * 方向键微调键盘挂接（window 级，随 registerCameraGizmo 安装一次）：
 * 仅当「选中节点为摄像机 + 运行时未运行」时拦截方向键（运行中方向键是舞台输入）；
 * 焦点在文本输入/交互控件上时不拦截（交给控件自身，如 Tabs 的 ←→ 切换）。
 */
function installCameraNudgeKeyboard(): void {
  if (typeof window === 'undefined') return;
  window.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const id = arrowNudgeCommand(e.key);
    if (id === null) return;
    if (!shouldHandleArrowNudge(e.target)) return;
    const { doc, selectedNodeId } = useProjectStore.getState();
    if (doc === null || selectedNodeId === null) return;
    const node = doc.nodes[selectedNodeId];
    if (node === undefined || !isCameraNode(node)) return;
    const rt = getRuntime();
    if (rt !== null && rt.vm.running) return; // 运行中：方向键留给舞台键盘输入
    e.preventDefault();
    void commandRegistry.execute(id, { step: e.shiftKey ? 10 : 1 });
  });
}

/**
 * 注册摄像机 gizmo 命令系（幂等；StagePanel 首次挂载时调用）：
 * - camera.nudge：微调选中摄像机位置（参数 { dx, dy }）
 * - camera.nudge.up/down/left/right：方向微调（参数 { step }，缺省 1；键盘 Shift=10）
 * 只走 commandRegistry 直注、不挂 hub 'command' 贡献：壳层 syncCommandContributions
 * 会把 hub 命令重注册为无参包装（run: () => handler()），覆盖掉带参 run，
 * 使 execute(id, { step }) 的参数丢失。命令保持 arg 契约稳定。
 */
export function registerCameraGizmo(): void {
  if (registered) return;
  registered = true;
  installGizmoStyles();
  installCameraNudgeKeyboard();

  const nudgeSelected = (dx: number, dy: number): void => {
    const { doc, selectedNodeId } = useProjectStore.getState();
    if (doc === null || selectedNodeId === null) return;
    const node = doc.nodes[selectedNodeId];
    if (node === undefined || !isCameraNode(node)) return;
    nudgeCamera(selectedNodeId, dx, dy);
  };

  const defs: ReadonlyArray<{ id: string; title: string; run(arg: unknown): void }> = [
    {
      id: 'camera.nudge',
      title: '微调摄像机位置（dx/dy）',
      run: (arg) => {
        const a = readNudgeArg(arg);
        if (a.dx === undefined && a.dy === undefined) return;
        nudgeSelected(a.dx ?? 0, a.dy ?? 0);
      },
    },
    {
      id: 'camera.nudge.up',
      title: '摄像机上移（Shift 加速）',
      run: (arg) => nudgeSelected(0, readNudgeArg(arg).step ?? 1),
    },
    {
      id: 'camera.nudge.down',
      title: '摄像机下移（Shift 加速）',
      run: (arg) => nudgeSelected(0, -(readNudgeArg(arg).step ?? 1)),
    },
    {
      id: 'camera.nudge.left',
      title: '摄像机左移（Shift 加速）',
      run: (arg) => nudgeSelected(-(readNudgeArg(arg).step ?? 1), 0),
    },
    {
      id: 'camera.nudge.right',
      title: '摄像机右移（Shift 加速）',
      run: (arg) => nudgeSelected(readNudgeArg(arg).step ?? 1, 0),
    },
  ];

  for (const def of defs) {
    commandRegistry.register({ id: def.id, title: def.title, run: def.run });
  }
}
