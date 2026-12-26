/**
 * @failfish-studio/plugin-api —— 插件/扩展/类库作者的唯一公开入口。
 * 插件只允许依赖本包（依赖图强制的 plugin 层规则）。
 * 这里是纯门面：类型重导出 + 插件模块形状约定，不含任何实现逻辑。
 */
import type { RegistryHub, ModuleManifest, Contribution } from '@failfish-studio/core';

export type {
  BlockClassDefinition,
  BlockDefinition,
  BlockInputSpec,
  BlockContext,
  TargetApi,
  VMFacade,
  ProjectDoc,
  ProjectNode,
  Value,
  Script,
  Block,
} from '@failfish-studio/core';
export type { RegistryHub, ModuleManifest, Contribution };

/** 插件/扩展/类库模块被加载时获得的上下文 */
export interface PluginContext {
  /** 统一注册表：一切能力（面板/命令/菜单/积木类/节点类型/…）经由此挂载 */
  readonly hub: RegistryHub;
  /** 本模块的清单（加载器已解析） */
  readonly manifest: ModuleManifest;
}

/** 用户提供的模块需导出的形状（JS 文件：export function register / dispose） */
export interface FailfishModule {
  register(ctx: PluginContext): void | Promise<void>;
  dispose?(): void | Promise<void>;
}
