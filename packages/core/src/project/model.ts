/**
 * 工程模型（ProjectDoc）：项目为工程文件夹，包含场景树、对象、脚本（积木）、
 * 造型、声音、动画、摄像机、材质与着色器、素材、扩展/插件声明、导出预设与设置。
 * 类型即 schema（validate.ts 做运行时校验）；结构可版本化、可 diff。
 */

export type ProjectKind = '2d' | '3d' | 'blank';
export type SceneType = '2d' | '3d' | 'ui';

/** 积木可持有的值 */
export type Value = number | string | boolean;

export interface ProjectSettings {
  stageWidth: number;
  stageHeight: number;
  fps: number;
  turbo: boolean;
  /** 云变量服务器；null = 禁用云变量 */
  cloudServerUrl: string | null;
  username: string;
}

export interface Variable {
  id: string;
  name: string;
  /** 云变量名必须以 ☁ 开头 */
  cloud: boolean;
  value: Value;
}

export interface ListVariable {
  id: string;
  name: string;
  items: Value[];
}

export interface Broadcast {
  id: string;
  name: string;
}

// ---------- 资源 ----------

export type AssetKind = 'image' | 'audio' | 'model' | 'font' | 'json';

export interface AssetEntry {
  id: string;
  name: string;
  kind: AssetKind;
  mime: string;
  /** 二进制内容（内存中持有；序列化时由持久层单独存储） */
  data?: Uint8Array;
  meta: Readonly<Record<string, string | number | boolean>>;
}

export interface ShaderParam {
  name: string;
  type: 'float' | 'int' | 'bool' | 'vec2' | 'vec3' | 'vec4' | 'color' | 'texture';
  default: Value;
}

export interface ShaderAsset {
  id: string;
  name: string;
  language: 'glsl' | 'wgsl' | 'both';
  vertex: string;
  fragment: string;
  params: ShaderParam[];
}

export interface MaterialAsset {
  id: string;
  name: string;
  shaderId: string | null;
  uniforms: Readonly<Record<string, Value>>;
  /** 纹理槽 → 资源 id */
  textures: Readonly<Record<string, string>>;
  blend: 'normal' | 'add' | 'multiply' | 'screen';
}

/** 动画数据由可选模块（骨骼动画等）按 format 校验，core 只做承载 */
export interface AnimationAsset {
  id: string;
  name: string;
  /** 如 'ff.skeleton-2d/1' */
  format: string;
  data: unknown;
}

// ---------- 场景树 ----------

export interface Transform2D {
  x: number;
  y: number;
  rotation: number;
  scaleX: number;
  scaleY: number;
}

export interface ShapeSpec {
  kind: 'rect' | 'ellipse' | 'triangle' | 'star';
  fill: string;
  stroke?: string;
  strokeWidth?: number;
}

export interface Costume {
  id: string;
  name: string;
  /** 造型来源：参数化图形或图片资源 */
  shape?: ShapeSpec;
  assetId?: string;
  width: number;
  height: number;
}

export interface SayBubble {
  text: string;
  kind: 'say' | 'think';
}

export interface NodeBase {
  id: string;
  name: string;
  parentId: string | null;
  /** 挂接在该节点上的积木脚本 */
  scripts: Script[];
  visible: boolean;
  locked: boolean;
}

export interface SceneBackground {
  kind: 'color' | 'asset';
  color?: string;
  assetId?: string;
}

export interface SceneNode extends NodeBase {
  type: 'scene';
  /** 场景类型标记；同一项目内 2D/3D/UI 可混用 */
  sceneType: SceneType;
  background: SceneBackground;
  order: string[];
}

export interface GroupNode extends NodeBase {
  type: 'group';
  order: string[];
}

export interface ObjectNode extends NodeBase {
  type: 'object';
  transform: Transform2D;
  costumes: Costume[];
  costumeIndex: number;
  zIndex: number;
  draggable: boolean;
  say: SayBubble | null;
}

/** 摄像机参数（2D/3D 通用容器；各类型只读自己关心的字段） */
export interface CameraProps {
  x: number;
  y: number;
  z: number;
  zoom: number;
  rotation: number;
  fov: number;
  near: number;
  far: number;
  orthographicSize: number;
  projection: 'perspective' | 'orthographic';
  /** 跟随目标（场景节点 id） */
  followTarget: string | null;
  /** 0 = 硬跟随，1 = 永不到达 */
  followSmoothing: number;
  bounds: { minX?: number; maxX?: number; minY?: number; maxY?: number } | null;
}

export interface CameraNode extends NodeBase {
  type: 'camera';
  /** 注册到模块注册表的摄像机类型 id（可扩展自定义摄像机） */
  cameraType: string;
  props: CameraProps;
}

/** 模块注册的自定义节点（mesh/light 等）：props 按 NodeTypeContribution schema 解释 */
export interface CustomNode extends NodeBase {
  type: string;
  props: Record<string, Value>;
}

export type ProjectNode = SceneNode | GroupNode | ObjectNode | CameraNode | CustomNode;

// ---------- 脚本与积木 ----------

export type BlockShape = 'hat' | 'stack' | 'c' | 'cap' | 'reporter' | 'boolean';

export interface ProcedureMutation {
  proccode: string;
  argNames: string[];
  argIds: string[];
  defaults: string[];
  warp: boolean;
}

export interface Block {
  id: string;
  /** 积木 opcode（全局唯一，解析为积木类成员） */
  opcode: string;
  /** 输入槽 → 子积木 id（reporter/boolean） */
  inputs: Record<string, string | null>;
  /** 下拉/枚举选择值（变量 id、广播 id、键名等） */
  fields: Record<string, string>;
  /** 字面量输入值 */
  literals: Record<string, Value>;
  /** C 型积木的子栈顶块 id（null = 空） */
  branches: (string | null)[];
  /** 顺序连接的下一块（null = 链尾） */
  next: string | null;
  /** 自定义积木定义/调用所需的变形数据 */
  mutation?: ProcedureMutation;
}

export interface Script {
  id: string;
  x: number;
  y: number;
  top: string | null;
  blocks: Record<string, Block>;
}

// ---------- 模块声明 ----------

export interface ModuleRef {
  id: string;
  version: string;
  source: 'builtin' | 'user-file' | 'user-url';
  origin?: string;
}

export type LibraryRef = ModuleRef;
export type ExtensionRef = ModuleRef;
export type PluginRef = ModuleRef;

// ---------- 导出 ----------

export interface ExportPreset {
  id: string;
  name: string;
  target: 'html' | 'desktop' | 'mobile';
  platform?: 'windows' | 'macos' | 'linux' | 'android' | 'ios';
  includeAssets: 'all' | string[];
  compression: boolean;
  obfuscate: boolean;
  iconAssetId?: string;
  templateId?: string;
}

// ---------- 工程文档 ----------

export interface ProjectDoc {
  formatVersion: 1;
  id: string;
  name: string;
  description: string;
  /** 建档时选择的类型；项目不锁死类型，2D/3D 场景可共存 */
  kind: ProjectKind;
  /** 扁平节点表（含场景树全部节点） */
  nodes: Record<string, ProjectNode>;
  rootScenes: string[];
  entrySceneId: string | null;
  /** 场景 → 当前摄像机节点 id */
  activeCameras: Record<string, string>;
  variables: Variable[];
  lists: ListVariable[];
  broadcasts: Broadcast[];
  assets: Record<string, AssetEntry>;
  shaders: Record<string, ShaderAsset>;
  materials: Record<string, MaterialAsset>;
  animations: Record<string, AnimationAsset>;
  libraries: LibraryRef[];
  extensions: ExtensionRef[];
  plugins: PluginRef[];
  exportPresets: ExportPreset[];
  settings: ProjectSettings;
}

export const DEFAULT_CAMERA_PROPS: Readonly<CameraProps> = {
  x: 0,
  y: 0,
  z: 10,
  zoom: 1,
  rotation: 0,
  fov: 60,
  near: 0.1,
  far: 1000,
  orthographicSize: 360,
  projection: 'orthographic',
  followTarget: null,
  followSmoothing: 0.1,
  bounds: null,
};

// ---------- 类型守卫（CustomNode.type 为任意字符串，联合判别必须走守卫） ----------

export function isSceneNode(node: ProjectNode): node is SceneNode {
  return node.type === 'scene';
}
export function isGroupNode(node: ProjectNode): node is GroupNode {
  return node.type === 'group';
}
export function isObjectNode(node: ProjectNode): node is ObjectNode {
  return node.type === 'object';
}
export function isCameraNode(node: ProjectNode): node is CameraNode {
  return node.type === 'camera';
}
export function isContainerNode(node: ProjectNode): node is SceneNode | GroupNode {
  return node.type === 'scene' || node.type === 'group';
}
export function isCustomNode(node: ProjectNode): node is CustomNode {
  return node.type !== 'scene' && node.type !== 'group' && node.type !== 'object' && node.type !== 'camera';
}

export const DEFAULT_SETTINGS: Readonly<ProjectSettings> = {
  stageWidth: 480,
  stageHeight: 360,
  fps: 60,
  turbo: false,
  cloudServerUrl: null,
  username: '',
};
