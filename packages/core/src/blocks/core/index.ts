/**
 * 核心积木类库：事件 / 控制 / 运算 / 变量与列表 / 对象 / 自定义过程。
 * 作为内置静态模块（load: 'static'）经 RegistryHub.registerBuiltinLibrary 注册。
 */
import type { BlockClassDefinition } from '../types';
import type { ModuleManifest } from '../../registry/manifest';
import { EVENT_BLOCKS } from './events';
import { CONTROL_BLOCKS } from './control';
import { OPERATOR_BLOCKS } from './operators';
import { VARIABLE_BLOCKS } from './variables';
import { OBJECT_BLOCKS } from './objects';
import { PROCEDURE_BLOCKS } from './procedures';

export * from './events';
export * from './control';
export * from './operators';
export * from './variables';
export * from './objects';
export * from './procedures';

/** 全部核心积木类（顺序即调色板顺序） */
export const CORE_BLOCK_CLASSES: readonly BlockClassDefinition[] = [
  EVENT_BLOCKS,
  CONTROL_BLOCKS,
  OPERATOR_BLOCKS,
  VARIABLE_BLOCKS,
  OBJECT_BLOCKS,
  PROCEDURE_BLOCKS,
];

/** 核心积木模块清单 */
export const CORE_BLOCKS_MANIFEST: ModuleManifest = {
  id: 'core-blocks',
  name: '核心积木',
  version: '0.1.0',
  layer: 'core',
  depends: [],
  optional: false,
  permissions: [],
  load: 'static',
  source: 'builtin',
  description: '事件、控制、运算、变量与列表、对象、自定义过程核心积木',
};
