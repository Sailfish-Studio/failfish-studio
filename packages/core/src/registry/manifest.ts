/** 模块清单与贡献（contribution）类型 —— 统一注册表的契约。 */

export type ModuleLayer =
  | 'core'
  | 'engine'
  | 'editor'
  | 'ui'
  | 'app'
  | 'library'
  | 'module'
  | 'packager'
  | 'plugin-api'
  | 'plugin';

export type ModulePermission =
  | 'network'
  | 'storage'
  | 'clipboard'
  | 'audio'
  | 'gpu'
  | 'notifications';

export type ModuleLoadMode = 'static' | 'lazy';

/** 模块来源：内置 / 用户本地文件 / 用户自填远程地址。无任何白名单与自动拉取。 */
export type ModuleSource = 'builtin' | 'user-file' | 'user-url';

export interface ModuleManifest {
  /** 模块唯一 id，如 'module-3d'、'lib-2d-essentials' */
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly layer: ModuleLayer;
  /** 依赖的模块 id 列表（加载顺序由注册表解析；循环依赖拒绝） */
  readonly depends: readonly string[];
  /** 可选模块可单独卸载；卸载不影响核心与其余模块 */
  readonly optional: boolean;
  readonly permissions: readonly ModulePermission[];
  /** static：宿主已 import；lazy：按需动态加载 */
  readonly load: ModuleLoadMode;
  readonly description?: string;
  readonly source: ModuleSource;
  /** user-file / user-url 的来源标识（文件名或 URL），加载前展示 */
  readonly origin?: string;
}

export type ContributionKind =
  | 'panel'
  | 'command'
  | 'menuItem'
  | 'toolbarItem'
  | 'setting'
  | 'nodeType'
  | 'cameraType'
  | 'exporter'
  | 'resourceType'
  | 'stageTool';

export interface ContributionBase {
  readonly id: string;
  /** 来源模块 id（注册表自动填充/校验） */
  readonly module: string;
  readonly title: string;
  readonly order?: number;
}

export interface PanelContribution extends ContributionBase {
  kind: 'panel';
  /** ui 层注册的组件 id */
  readonly component: string;
  readonly placement: 'left' | 'right' | 'center' | 'modal' | 'toolbar';
  readonly icon?: string;
}

export type CommandHandler = () => void | Promise<void>;

export interface CommandContribution extends ContributionBase {
  kind: 'command';
  readonly shortcut?: string;
  /** 激活条件（暂为保留字段） */
  readonly when?: string;
  readonly handler: CommandHandler;
}

export interface MenuItemContribution extends ContributionBase {
  kind: 'menuItem';
  /** 菜单路径，如 'file.new'、'edit.undo' */
  readonly path: string;
  /** 触发的命令 id */
  readonly command: string;
}

export interface ToolbarItemContribution extends ContributionBase {
  kind: 'toolbarItem';
  readonly icon: string;
  readonly command: string;
}

export interface SettingContribution extends ContributionBase {
  kind: 'setting';
  readonly section: string;
  readonly key: string;
  readonly type: 'boolean' | 'number' | 'string' | 'enum';
  readonly default: string | number | boolean;
  readonly options?: readonly string[];
  readonly description?: string;
}

/** 节点属性检查器 schema */
export interface PropSchema {
  readonly name: string;
  readonly label: string;
  readonly type: 'number' | 'string' | 'boolean' | 'enum' | 'color' | 'asset' | 'node' | 'angle';
  readonly options?: readonly string[];
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
}

export interface NodeTypeContribution extends ContributionBase {
  kind: 'nodeType';
  /** 节点 type 字符串，如 'mesh'、'light' */
  readonly nodeType: string;
  readonly label: string;
  readonly icon?: string;
  readonly category?: string;
  readonly defaults: Readonly<Record<string, string | number | boolean>>;
  readonly props: readonly PropSchema[];
}

export interface CameraTypeContribution extends ContributionBase {
  kind: 'cameraType';
  /** CameraNode.cameraType 字符串，如 'camera-2d'、'camera-3d-perspective' */
  readonly cameraType: string;
  readonly label: string;
  readonly dimension: '2d' | '3d';
  readonly projection: 'perspective' | 'orthographic';
  readonly defaults: Readonly<Record<string, string | number | boolean>>;
}

export interface ExporterContribution extends ContributionBase {
  kind: 'exporter';
  readonly exporter: string;
  readonly label: string;
  readonly target: 'html' | 'desktop' | 'mobile';
  readonly description?: string;
}

export interface ResourceTypeContribution extends ContributionBase {
  kind: 'resourceType';
  readonly resourceType: string;
  readonly label: string;
  readonly extensions: readonly string[];
  readonly mimeTypes?: readonly string[];
}

export interface StageToolContribution extends ContributionBase {
  kind: 'stageTool';
  readonly icon: string;
  readonly command: string;
}

export type Contribution =
  | PanelContribution
  | CommandContribution
  | MenuItemContribution
  | ToolbarItemContribution
  | SettingContribution
  | NodeTypeContribution
  | CameraTypeContribution
  | ExporterContribution
  | ResourceTypeContribution
  | StageToolContribution;

export type TypedContribution<K extends ContributionKind> = Extract<Contribution, { kind: K }>;
