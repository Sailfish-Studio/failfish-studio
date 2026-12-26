/**
 * 积木定义与积木类契约。
 * 「积木类」= 类库中的类：类名、继承关系、成员积木、类型签名、图标与分类。
 * 定义与执行逻辑一起注册（registry 强制校验，不允许只注册类不注册执行逻辑）。
 */
import type { Block, BlockShape, Script, Value } from '../project/model';

export type { BlockShape };

export type BlockInputType =
  | 'number'
  | 'string'
  | 'boolean'
  | 'any'
  | 'enum'
  | 'variable'
  | 'list'
  | 'broadcast'
  | 'color'
  | 'angle';

export interface BlockInputSpec {
  readonly name: string;
  readonly type: BlockInputType;
  /** enum 的静态选项；variable/list/broadcast 的选项由编辑器按工程动态提供 */
  readonly options?: readonly string[];
  readonly default?: Value;
}

/** 积木执行结果：同步 / 异步 / 生成器（yield = 协作式暂停到下一帧） */
export type BlockRunResult = void | Promise<void> | Generator<void, void, unknown>;

/** 运行时对象（目标）对外 API：供积木读写属性 */
export interface TargetApi {
  readonly id: string;
  readonly name: string;
  readonly isClone: boolean;
  readonly cloneOf: string | null;
  /** 已被删除（含删除克隆）后为 false，积木执行前应检查 */
  readonly exists: boolean;
  /** 对象基础变换（核心） */
  x: number;
  y: number;
  rotation: number;
  scaleX: number;
  scaleY: number;
  visible: boolean;
  zIndex: number;
  parent: string | null;
  /** 外观状态（类库使用） */
  costumeIndex: number;
  size: number;
  say: { text: string; kind: 'say' | 'think' } | null;
  effects: Record<string, number>;
  /** 变量与列表（id 键；全局变量同一存储） */
  getVar(id: string): Value | undefined;
  setVar(id: string, value: Value): void;
  getList(id: string): readonly Value[] | undefined;
  setList(id: string, items: Value[]): void;
}

/** VM 对积木暴露的公开能力 */
export interface VMFacade {
  readonly running: boolean;
  readonly turbo: boolean;
  /** 当前帧时间戳（ms） */
  now(): number;
  broadcast(name: string, wait?: boolean): Promise<void> | void;
  stopAll(): void;
  stopTarget(nodeId: string): void;
  keyPressed(key: string): boolean;
  createCloneOf(nodeId: string): TargetApi | null;
  targets(): readonly TargetApi[];
  /** 全局变量默认值读取（声明于工程文档） */
  varDefault(id: string): Value;
}

/** 积木执行上下文 */
export interface BlockContext {
  readonly vm: VMFacade;
  readonly target: TargetApi;
  /** 已求值的输入参数（字面量 + 已求值报告器），键为输入名 */
  readonly args: Readonly<Record<string, Value>>;
  readonly block: Block;
  readonly script: Script;
}

export interface BlockDefinition {
  /** 全局唯一 opcode，如 'control.wait' */
  readonly opcode: string;
  readonly shape: BlockShape;
  /** 显示文本，%NAME 为输入占位（NAME 必须与 inputs 键一致），如 '移动 %STEPS 步' */
  readonly spec: string;
  readonly inputs?: Readonly<Record<string, BlockInputSpec>>;
  /** C 型积木子栈数 */
  readonly branches?: number;
  /** cap 积木（停止/删除克隆：链尾，无 next） */
  readonly terminal?: boolean;
  /** 不出现在调色板（过程定义等） */
  readonly hidden?: boolean;
  /** stack/c/cap 必须提供 run；reporter/boolean 必须提供 evaluate（registry 强制） */
  readonly run?: (ctx: BlockContext) => BlockRunResult;
  readonly evaluate?: (ctx: BlockContext) => Value | Promise<Value>;
}

/** 积木类定义 */
export interface BlockClassDefinition {
  /** 全局类名（其他库可按名引用、继承、实例化），如 'ff.motion' */
  readonly id: string;
  readonly label: string;
  readonly icon?: string;
  /** 调色板/积木主色（hex） */
  readonly color?: string;
  /** 继承另一个积木类（单继承；不支持多重继承） */
  readonly extends?: string;
  readonly order?: number;
  readonly blocks: readonly BlockDefinition[];
}

/** 类库清单（内置包或用户本地/远程文件加载） */
export interface BlockLibraryManifest {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly description?: string;
  /** 依赖的其他类库 id；按依赖顺序解析，循环依赖拒绝 */
  readonly depends: readonly string[];
}
