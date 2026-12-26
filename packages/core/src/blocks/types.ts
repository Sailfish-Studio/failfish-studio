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
  /** 所属节点 id（本体与其 id 相同；克隆与其本体一致） */
  readonly nodeId?: string;
  /** 运行时删除自身：克隆被直接移除；本体仅在运行时标记删除（exists=false），loadDoc 后恢复 */
  deleteSelf?(): void;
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

/** 线程级运行时能力（VM sequencer 注入到 BlockContext.thread；供过程类积木使用） */
export interface ThreadFacade {
  /**
   * 查找过程定义、压入调用帧并执行过程体（生成器：过程体执行完毕，含 return 信号，后恢复调用方）。
   * 未找到定义时安静跳过。warp=true 的过程内部不逐帧让步（由 VM 在预算耗尽时强制让步）。
   */
  callProcedure(
    proccode: string,
    params: Record<string, Value>,
    warp: boolean,
    preferNodeId: string,
  ): Generator<void, void, unknown>;
  /** 当前帧的过程参数（argId → 值） */
  getParam(argId: string): Value | undefined;
  /** 当前帧的过程参数（参数名 → 值） */
  getParamByName(name: string): Value | undefined;
  /** 最近一次过程返回值（procedures.return 设置） */
  readonly returnValue: Value | undefined;
  /** 是否处于 warp（不逐帧让步）过程内 */
  readonly inWarp: boolean;
}

/** 积木执行上下文 */
export interface BlockContext {
  readonly vm: VMFacade;
  readonly target: TargetApi;
  /** 已求值的输入参数（字面量 + 已求值报告器），键为输入名 */
  readonly args: Readonly<Record<string, Value>>;
  readonly block: Block;
  readonly script: Script;
  /**
   * C 型积木子栈执行（sequencer 注入）。run 生成器里 `yield* ctx.runBranch(0)` 执行子栈；
   * 「跳出循环」信号（LoopBreakSignal）由循环积木自行捕获。
   */
  readonly runBranch: (index: number) => Generator<void, void, unknown>;
  /**
   * 重新求值输入槽（循环条件等随迭代变化的输入；sequencer 注入）。
   * 输入插槽中的异步报告器由 VM 负责等待后回填。
   */
  readonly evalInput?: (name: string) => Generator<void, Value, unknown>;
  /** 线程级能力（过程调用等；sequencer 注入） */
  readonly thread?: ThreadFacade;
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
