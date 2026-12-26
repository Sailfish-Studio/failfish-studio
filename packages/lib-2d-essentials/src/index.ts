/**
 * @failfish-studio/lib-2d-essentials —— 2D 基础类库（外观/移动扩展/感知/声音/背景）。
 *
 * 类库只 import core；engine/editor/ui 的能力经 VM 服务定位器注入。
 * 服务契约（两个类库共用；宿主侧负责实现注入，缺失时安全 no-op）：
 *
 * - vm.getService('audio'): AudioService ——
 *     play(assetId, opts?: { loop?: boolean }): { stop(): void; done: Promise<void> } | null
 *     stopAll(): void
 *     setVolume?(v: number): void   // 音量 0..100
 *     volume?(): number
 *   注：声音积木的下拉值为音频资源名（doc.assets 中 kind='audio'），原样透传给
 *   play，由服务实现负责解析为实际音频数据。
 * - vm.getService('stage'): StageService ——
 *     setBackdropColor(color: string): void
 *     getBackdropColor?(): string
 *     getCostumeSize?(target): { width: number; height: number }
 *     costumeName?(target, index?): string | undefined   // 缺省 index = 当前造型
 *
 * 服务访问一律经 vm.getService<T>(key)（core VirtualMachine 提供），拿不到时每库
 * 每 key console.warn 一次并安全跳过；积木实现绝不抛异常（数值兜底、try/catch）。
 *
 * 动态枚举约定：inputs 中 type 'enum' 且无 options 的槽位（造型名/声音名）由
 * 编辑器按工程文档动态填充，运行时值存 block.fields（与核心类一致）。
 *
 * 继承关系：
 * - ff.motion2d extends ff.object（跨包继承：核心「对象」类）
 * - ff.looks.ext   extends ff.looks（库内继承）
 */
import type { BlockClassDefinition, ModuleManifest, RegistryHub } from '@failfish-studio/core';
import { LOOKS_BLOCKS } from './looks';
import { MOTION2D_BLOCKS } from './motion2d';
import { SENSING_BLOCKS } from './sensing';
import { SOUND_BLOCKS } from './sound';
import { BACKDROP_BLOCKS } from './backdrop';
import { LOOKS_EXT_BLOCKS } from './ext';

export type { AudioHandle, AudioService, StageService } from './services';

export const LIB_ID = 'lib-2d-essentials';

export const LIB_MANIFEST: ModuleManifest = {
  id: LIB_ID,
  name: '2D 基础类库',
  version: '0.1.0',
  layer: 'library',
  depends: [],
  optional: true,
  permissions: [],
  load: 'static',
  source: 'builtin',
  description: '说/思考气泡、外观特效、图层、边缘反弹、造型/背景切换、声音播放、感知。',
};

export const LIB_CLASSES: readonly BlockClassDefinition[] = [
  LOOKS_BLOCKS,
  MOTION2D_BLOCKS,
  SENSING_BLOCKS,
  SOUND_BLOCKS,
  BACKDROP_BLOCKS,
  LOOKS_EXT_BLOCKS,
];

export function registerLibrary(hub: RegistryHub): void {
  hub.registerBuiltinLibrary(LIB_MANIFEST, LIB_CLASSES);
}
