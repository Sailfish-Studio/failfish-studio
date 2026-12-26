/**
 * @failfish-studio/lib-math —— 数学与噪声类库（向量、数学扩展、柏林噪声、字符串与正则）。
 *
 * 类库只 import core；不依赖 engine/editor/ui，也不消费 VM 服务。
 * 服务契约（两个类库共用，此处一并记录；本库积木均为纯计算，实际不使用服务）：
 *
 * - vm.getService('audio'): AudioService ——
 *     play(assetId, opts?: { loop?: boolean }): { stop(): void; done: Promise<void> } | null
 *     stopAll(): void
 *     setVolume?(v: number): void   // 音量 0..100
 *     volume?(): number
 * - vm.getService('stage'): StageService ——
 *     setBackdropColor(color: string): void
 *     getBackdropColor?(): string
 *     getCostumeSize?(target): { width: number; height: number }
 *     costumeName?(target, index?): string | undefined
 *
 * 服务访问一律经 vm.getService<T>(key)（core VirtualMachine 提供），拿不到时每库
 * 每 key console.warn 一次并安全跳过；积木实现绝不抛异常（数值兜底、正则 try/catch）。
 */
import type { BlockClassDefinition, ModuleManifest, RegistryHub } from '@failfish-studio/core';
import { VECTOR_BLOCKS } from './vectors';
import { MATH_EXTRA_BLOCKS } from './math-extra';
import { NOISE_BLOCKS } from './noise';
import { STRING_BLOCKS } from './strings';

export const LIB_ID = 'lib-math';

export const LIB_MANIFEST: ModuleManifest = {
  id: LIB_ID,
  name: '数学与噪声类库',
  version: '0.1.0',
  layer: 'library',
  depends: [],
  optional: true,
  permissions: [],
  load: 'static',
  source: 'builtin',
  description: '向量运算、数学扩展、柏林噪声、字符串与正则。',
};

export const LIB_CLASSES: readonly BlockClassDefinition[] = [
  VECTOR_BLOCKS,
  MATH_EXTRA_BLOCKS,
  NOISE_BLOCKS,
  STRING_BLOCKS,
];

export function registerLibrary(hub: RegistryHub): void {
  hub.registerBuiltinLibrary(LIB_MANIFEST, LIB_CLASSES);
}
