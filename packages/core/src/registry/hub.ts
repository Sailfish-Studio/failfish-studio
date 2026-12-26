/**
 * RegistryHub：统一注册表的组合根。
 * 面板、命令、菜单、工具栏、设置、节点/摄像机/导出器类型 → ModuleRegistry 贡献；
 * 积木类 → BlockClassRegistry；模块卸载时两者自动同步。
 */
import { BlockClassRegistry } from '../blocks/registry';
import type { BlockClassDefinition } from '../blocks/types';
import { ModuleRegistry } from './module-registry';
import type { ModuleManifest } from './manifest';

export class RegistryHub {
  readonly modules = new ModuleRegistry();
  readonly blockClasses = new BlockClassRegistry();

  constructor() {
    this.modules.bus.on('module:unloaded', ({ id }) => {
      this.blockClasses.unregisterModule(id);
    });
  }

  /** 内置静态类库：注册清单 + 积木类 + 标记加载完成 */
  registerBuiltinLibrary(manifest: ModuleManifest, classes: readonly BlockClassDefinition[]): void {
    this.modules.register(manifest);
    for (const c of classes) {
      this.blockClasses.registerClass(c, manifest.id);
    }
    this.modules.markLoaded(manifest.id);
  }

  /** 用户提供的类库（本地文件 / 自填远程地址），结构校验后注册；失败只影响自身 */
  registerUserLibrary(
    manifest: ModuleManifest,
    classes: readonly BlockClassDefinition[],
  ): { ok: true } | { ok: false; error: string } {
    try {
      this.modules.register(manifest);
      for (const c of classes) {
        this.blockClasses.registerClass(c, manifest.id);
      }
      this.modules.markLoaded(manifest.id, () => {
        this.blockClasses.unregisterModule(manifest.id);
      });
      return { ok: true };
    } catch (err) {
      // 回滚：注册一半失败不影响已有状态
      this.blockClasses.unregisterModule(manifest.id);
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }
}
