/**
 * WASM 桥模式骨架（Rust/WASM 阶段的基础设施；v1 无内置 wasm 资源）。
 *
 * 用法：register(name, url, tsFallback) 同步返回 TS 实现，调用方立刻可用；
 * 后台以 WebAssembly.instantiateStreaming 流式加载 url，成功后
 * activeWasm[name] = 实例导出对象，wasmActive(name) === true（之后可通过 active(name) 取用）。
 * 任何失败（无 WebAudio/网络错误/编译错误）都静默回退到 TS 实现，绝不影响调用方。
 * 注意：url 由模块注册方提供（用户自填地址），引擎自身不内置任何网络资源。
 */
export interface WasmBridgeEntry<T> {
  readonly name: string;
  /** 流式实例化；环境不支持或加载失败时返回 null（TS 回退继续生效） */
  load(): Promise<T | null>;
}

interface Registration {
  readonly name: string;
  readonly run: () => Promise<unknown | null>;
}

export class WasmBridge {
  private entries = new Map<string, Registration>();
  private activeWasm = new Map<string, unknown>();

  /**
   * 注册一个 wasm 资源并立即返回 TS 回退实现。
   * 加载在后台进行，成功后 wasmActive(name) === true；
   * 同名重复注册视为替换（旧结果不再生效）。
   */
  register<T>(name: string, url: string, tsFallback: T): T {
    const entry: WasmBridgeEntry<T> = {
      name,
      load: async (): Promise<T | null> => {
        if (typeof WebAssembly === 'undefined' || typeof fetch === 'undefined') return null;
        const response = await fetch(url);
        if (!response.ok) return null;
        const { instance } = await WebAssembly.instantiateStreaming(response);
        // wasm 模块的导出需与 T 形状一致（由注册方保证）
        return instance.exports as unknown as T;
      },
    };
    const registration: Registration = { name, run: entry.load };
    this.entries.set(name, registration);
    void registration
      .run()
      .then((loaded) => {
        if (loaded !== null && this.entries.get(name) === registration) {
          this.activeWasm.set(name, loaded);
        }
      })
      .catch(() => {
        // 静默回退：继续使用 TS 实现
      });
    return tsFallback;
  }

  /** 该 wasm 资源是否已激活。 */
  wasmActive(name: string): boolean {
    return this.activeWasm.has(name);
  }

  /** 取激活的 wasm 实现（未激活为 null）；形状由注册方保证。 */
  active<T>(name: string): T | null {
    const value = this.activeWasm.get(name);
    return value === undefined ? null : (value as T);
  }

  /** 当前注册项与激活状态快照。 */
  list(): Array<{ name: string; active: boolean }> {
    return [...this.entries.values()].map((r) => ({ name: r.name, active: this.activeWasm.has(r.name) }));
  }

  /** 清空全部注册与激活状态（模块卸载/热重载）。 */
  clear(): void {
    this.entries.clear();
    this.activeWasm.clear();
  }
}
