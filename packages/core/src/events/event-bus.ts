/** 类型化事件总线：core 层基础设施，无任何外部依赖。 */
export type Unsubscribe = () => void;

export interface EventMap {
  readonly [type: string]: unknown;
}

type Handler<T> = (payload: T) => void;

export class EventBus<M extends EventMap> {
  private handlers = new Map<keyof M, Set<Handler<never>>>();

  on<K extends keyof M & string>(type: K, handler: Handler<M[K]>): Unsubscribe {
    let set = this.handlers.get(type);
    if (!set) {
      set = new Set();
      this.handlers.set(type, set);
    }
    set.add(handler as Handler<never>);
    return () => this.off(type, handler);
  }

  once<K extends keyof M & string>(type: K, handler: Handler<M[K]>): Unsubscribe {
    const off = this.on(type, (payload) => {
      off();
      handler(payload);
    });
    return off;
  }

  off<K extends keyof M & string>(type: K, handler: Handler<M[K]>): void {
    this.handlers.get(type)?.delete(handler as Handler<never>);
  }

  emit<K extends keyof M & string>(type: K, payload: M[K]): void {
    const set = this.handlers.get(type);
    if (!set) return;
    for (const handler of [...set]) {
      try {
        (handler as unknown as Handler<M[K]>)(payload);
      } catch (err) {
        // 单个处理器抛错不得影响其他处理器或调用方
        console.error(`[event-bus] 处理器异常 (${type})`, err);
      }
    }
  }

  listenerCount(type?: keyof M & string): number {
    if (type === undefined) {
      let n = 0;
      for (const set of this.handlers.values()) n += set.size;
      return n;
    }
    return this.handlers.get(type)?.size ?? 0;
  }

  clear(): void {
    this.handlers.clear();
  }
}
