/**
 * 编辑器全局 RegistryHub 单例。
 *
 * 壳层（boot/modules.ts）与所有面板/运行时代码应统一通过本入口取得 hub，
 * 保证「面板贡献、命令、积木类注册表、VM classRegistry」共享同一注册表。
 * editor 包未导出 getHub（见任务契约差异），本文件即编辑器 app 层的唯一 hub 来源。
 *
 * 单例惰性创建时自注册内置静态模块（core-blocks / engine）；
 * 若宿主已提前用同一单例注册过则自动跳过（幂等，不会抛 id 冲突）。
 */
import { CORE_BLOCK_CLASSES, CORE_BLOCKS_MANIFEST, RegistryHub } from '@failfish-studio/core';
import { registerEngine } from '@failfish-studio/engine';

let instance: RegistryHub | null = null;

export function getHub(): RegistryHub {
  if (instance !== null) return instance;
  const hub = new RegistryHub();
  try {
    if (!hub.modules.has('core-blocks')) {
      hub.registerBuiltinLibrary(CORE_BLOCKS_MANIFEST, CORE_BLOCK_CLASSES);
    }
  } catch (err) {
    // 失败隔离：注册失败只影响调色板内容，不阻断编辑器启动
    console.error('[hub] 核心积木库注册失败', err);
  }
  try {
    if (!hub.modules.has('engine')) {
      registerEngine(hub);
    }
  } catch (err) {
    console.error('[hub] 引擎模块注册失败', err);
  }
  instance = hub;
  return hub;
}
