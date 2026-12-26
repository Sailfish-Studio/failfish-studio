/**
 * 统一模块注册表：清单、贡献、懒加载与失败隔离。
 * 任何可选模块/插件的加载失败只影响自身，绝不冒泡到宿主。
 */
import { EventBus } from '../events/event-bus';
import type {
  Contribution,
  ContributionKind,
  ModuleManifest,
  TypedContribution,
} from './manifest';

export type ModuleState = 'registered' | 'loading' | 'loaded' | 'failed' | 'unloaded';

export type RegistryEvents = {
  'module:registered': { id: string };
  'module:loaded': { id: string };
  'module:failed': { id: string; error: string };
  'module:unloaded': { id: string };
  'contribution:changed': { kind: ContributionKind; module: string };
};

export interface ModuleEntry {
  readonly manifest: ModuleManifest;
  state: ModuleState;
  error?: string;
}

/** 懒加载模块需要导出的形状 */
export interface LoadableModule {
  register?: (ctx: { manifest: ModuleManifest; registry: ModuleRegistry }) => void | Promise<void>;
  dispose?: () => void | Promise<void>;
}

/** 入口解析器：宿主提供静态 import 映射（Vite 可分析），注册表按 id 取 loader */
export type EntryResolver = (id: string) => (() => Promise<LoadableModule>) | undefined;

export class ModuleRegistry {
  readonly bus = new EventBus<RegistryEvents>();
  private entries = new Map<string, ModuleEntry>();
  private contributions = new Map<ContributionKind, Map<string, TypedContribution<ContributionKind>>>();
  private disposers = new Map<string, () => void | Promise<void>>();
  private entryResolver: EntryResolver | null = null;

  setEntryResolver(resolver: EntryResolver): void {
    this.entryResolver = resolver;
  }

  register(manifest: ModuleManifest): void {
    if (this.entries.has(manifest.id)) {
      throw new Error(`模块 id 冲突: ${manifest.id}（已有 ${this.entries.get(manifest.id)?.manifest.name}）`);
    }
    this.entries.set(manifest.id, { manifest, state: 'registered' });
    this.bus.emit('module:registered', { id: manifest.id });
  }

  has(id: string): boolean {
    return this.entries.has(id);
  }

  get(id: string): ModuleEntry | undefined {
    return this.entries.get(id);
  }

  state(id: string): ModuleState | undefined {
    return this.entries.get(id)?.state;
  }

  list(): ModuleEntry[] {
    return [...this.entries.values()];
  }

  /** 静态模块：代码已由宿主 import 执行，这里只标记状态 */
  markLoaded(id: string, dispose?: () => void | Promise<void>): void {
    const entry = this.entries.get(id);
    if (!entry) throw new Error(`模块未注册: ${id}`);
    entry.state = 'loaded';
    if (dispose) this.disposers.set(id, dispose);
    this.bus.emit('module:loaded', { id });
  }

  /**
   * 加载模块（懒加载走动态 import + register()）。
   * 失败隔离：任何异常都被捕获为模块自身状态，永不抛出。
   */
  async load(id: string): Promise<{ ok: true } | { ok: false; error: string }> {
    const entry = this.entries.get(id);
    if (!entry) return { ok: false, error: `模块未注册: ${id}` };
    if (entry.state === 'loaded') return { ok: true };
    if (entry.state === 'loading') return { ok: false, error: `模块正在加载: ${id}` };
    if (entry.state === 'failed') {
      // 允许失败后重试
      entry.state = 'registered';
    }
    if (entry.manifest.load !== 'lazy') {
      this.markLoaded(id);
      return { ok: true };
    }
    const loader = this.entryResolver?.(id);
    if (!loader) {
      entry.state = 'failed';
      entry.error = `无可用的懒加载入口: ${id}`;
      this.bus.emit('module:failed', { id, error: entry.error });
      return { ok: false, error: entry.error };
    }
    entry.state = 'loading';
    try {
      const mod = await loader();
      if (mod.register) {
        await mod.register({ manifest: entry.manifest, registry: this });
      }
      entry.state = 'loaded';
      entry.error = undefined;
      if (mod.dispose) this.disposers.set(id, mod.dispose);
      this.bus.emit('module:loaded', { id });
      return { ok: true };
    } catch (err) {
      entry.state = 'failed';
      entry.error = err instanceof Error ? `${err.message}` : String(err);
      this.bus.emit('module:failed', { id, error: entry.error });
      return { ok: false, error: entry.error };
    }
  }

  /** 卸载：移除该模块全部贡献并调用 dispose；核心与其余模块不受影响 */
  async unload(id: string): Promise<{ ok: true } | { ok: false; error: string }> {
    const entry = this.entries.get(id);
    if (!entry) return { ok: false, error: `模块未注册: ${id}` };
    try {
      await this.disposers.get(id)?.();
      this.disposers.delete(id);
      this.removeContributionsOf(id);
      entry.state = 'unloaded';
      this.bus.emit('module:unloaded', { id });
      return { ok: true };
    } catch (err) {
      entry.state = 'failed';
      entry.error = err instanceof Error ? err.message : String(err);
      this.bus.emit('module:failed', { id, error: entry.error });
      return { ok: false, error: entry.error };
    }
  }

  addContribution<C extends ContributionKind>(contribution: TypedContribution<C>): void {
    const module = this.entries.get(contribution.module);
    if (!module) throw new Error(`贡献来自未注册模块: ${contribution.module}（${contribution.id}）`);
    let byKind = this.contributions.get(contribution.kind);
    if (!byKind) {
      byKind = new Map();
      this.contributions.set(contribution.kind, byKind);
    }
    const key = `${contribution.module}/${contribution.id}`;
    // 同 key 重复注册视为更新（模块热重载/重装场景）
    byKind.set(key, contribution);
    this.bus.emit('contribution:changed', { kind: contribution.kind, module: contribution.module });
  }

  getContributions<C extends ContributionKind>(kind: C): TypedContribution<C>[] {
    const byKind = this.contributions.get(kind);
    if (!byKind) return [];
    return ([...byKind.values()] as TypedContribution<C>[]).sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
  }

  findContribution<C extends ContributionKind>(kind: C, id: string): TypedContribution<C> | undefined {
    return this.getContributions(kind).find((c) => c.id === id);
  }

  removeContributionsOf(moduleId: string): void {
    for (const [kind, byKind] of this.contributions) {
      for (const key of [...byKind.keys()]) {
        if (key.startsWith(`${moduleId}/`)) {
          byKind.delete(key);
          this.bus.emit('contribution:changed', { kind, module: moduleId });
        }
      }
    }
  }
}
