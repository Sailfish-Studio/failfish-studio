/**
 * 运行时组装：VM 步进循环 + 云变量上行桥。
 *
 * VMRuntime / CloudRuntime 为最小结构接口（鸭子类型）——core 的 VM 与云客户端
 * 正由并行开发，此处不做编译期依赖；任何满足以下形状的运行期对象即可协作。
 * core 侧实现就绪后，若实际事件负载为 { name, value }，'var-changed' 桥即可工作。
 */
import type { ProjectDoc } from '@failfish-studio/core';

export interface VMRuntime {
  greenFlag(): void;
  stopAll(): void;
  step(frameBudgetMs?: number): void;
  loadDoc(doc: ProjectDoc): void;
  targets(): readonly unknown[];
  events: { on(type: string, cb: (payload: never) => void): () => void };
  readonly running: boolean;
}

export interface CloudRuntime {
  connect(): Promise<void>;
  set(name: string, value: number | string): void;
  onChange(cb: (name: string, value: string) => void): void;
  close(): void;
}

export interface RuntimeFrameStats {
  fps: number;
  frameMs: number;
  running: boolean;
  targets: number;
  time: number;
}

export interface EditorRuntime {
  start(): void;
  stop(): void;
  dispose(): void;
  onFrame(cb: (stats: unknown) => void): () => void;
}

export interface EditorRuntimeOptions {
  doc: ProjectDoc;
  vm: VMRuntime;
  /** 启动前回调（如：停止上一次运行、重置舞台状态） */
  onBeforeStart?: () => void;
  /** 提供后启用云变量上行桥 */
  cloud?: { client: CloudRuntime; projectId: string };
}

interface VarChangedEvent {
  /** core VM 负载为 { id, value, cloud }；name 仅为兼容保留 */
  id?: unknown;
  name?: unknown;
  value?: unknown;
}

const FPS_WINDOW = 30;
const FRAME_STEP_MS = 16;

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

export function createEditorRuntime(opts: EditorRuntimeOptions): EditorRuntime {
  let running = false;
  let disposed = false;
  let loopHandle: number | ReturnType<typeof setTimeout> | null = null;
  const frameCallbacks = new Set<(stats: unknown) => void>();
  const frameTimestamps: number[] = [];

  const hasRaf = typeof requestAnimationFrame === 'function';

  function schedule(): void {
    if (hasRaf) loopHandle = requestAnimationFrame(tick);
    else loopHandle = setTimeout(tick, FRAME_STEP_MS);
  }

  function cancelLoop(): void {
    if (loopHandle === null) return;
    if (hasRaf && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(loopHandle as number);
    } else {
      clearTimeout(loopHandle as ReturnType<typeof setTimeout>);
    }
    loopHandle = null;
  }

  function tick(): void {
    loopHandle = null;
    if (!running || disposed) return;
    const startedAt = nowMs();
    try {
      opts.vm.step(); // 帧预算由 VM 默认策略决定（frameBudgetMs 可选）
    } catch (err) {
      console.error('[runtime] VM 步进异常', err);
    }
    const endedAt = nowMs();
    frameTimestamps.push(endedAt);
    if (frameTimestamps.length > FPS_WINDOW) frameTimestamps.shift();
    const windowSpan = frameTimestamps.length >= 2 ? frameTimestamps[frameTimestamps.length - 1] - frameTimestamps[0] : 0;
    const fps = windowSpan > 0 ? ((frameTimestamps.length - 1) * 1000) / windowSpan : 0;
    const stats: RuntimeFrameStats = {
      fps: Math.round(fps * 10) / 10,
      frameMs: Math.round((endedAt - startedAt) * 100) / 100,
      running: opts.vm.running,
      targets: opts.vm.targets().length,
      time: endedAt,
    };
    for (const cb of [...frameCallbacks]) {
      try {
        cb(stats);
      } catch (err) {
        console.error('[runtime] 帧回调异常', err);
      }
    }
    schedule();
  }

  // 云变量上行桥：VM 内以 '☁' 开头的变量变更 → 上报云服务器。
  // core VM 的 'var-changed' 负载为 { id, value, cloud }；名字由文档变量表解析。
  // 下行（服务器 → 编辑器）v1 不处理，由 VM 侧自行同步；此处只实现上行。
  const cloudVarName = (id: string): string | null => {
    const v = opts.doc.variables.find((x) => x.id === id);
    return v !== undefined && v.cloud && v.name.startsWith('☁') ? v.name : null;
  };
  const offVarChanged = opts.vm.events.on('var-changed', (payload: never) => {
    if (!opts.cloud || !running) return;
    const event = payload as unknown as VarChangedEvent;
    const name = typeof event?.name === 'string' ? event.name : typeof event?.id === 'string' ? cloudVarName(event.id) : null;
    if (
      name !== null &&
      name.startsWith('☁') &&
      (typeof event.value === 'number' || typeof event.value === 'string')
    ) {
      try {
        opts.cloud.client.set(name, event.value);
      } catch (err) {
        console.error('[runtime] 云变量上行失败', err);
      }
    }
  });

  return {
    start(): void {
      if (disposed || running) return;
      running = true;
      opts.onBeforeStart?.();
      try {
        opts.vm.loadDoc(opts.doc);
        opts.vm.greenFlag();
      } catch (err) {
        console.error('[runtime] 启动失败', err);
      }
      if (opts.cloud) {
        // start 为同步入口：连接异步进行，失败只记录不阻断启动
        opts.cloud.client
          .connect()
          .then(() => {
            /* 连接成功后 'var-changed' 桥自动生效 */
          })
          .catch((err) => {
            console.error('[runtime] 云变量服务器连接失败', err);
          });
      }
      frameTimestamps.length = 0;
      schedule();
    },

    stop(): void {
      running = false;
      cancelLoop();
      try {
        opts.vm.stopAll();
      } catch (err) {
        console.error('[runtime] 停止异常', err);
      }
      try {
        opts.cloud?.client.close();
      } catch (err) {
        console.error('[runtime] 云连接关闭异常', err);
      }
    },

    dispose(): void {
      if (disposed) return;
      disposed = true;
      this.stop();
      offVarChanged();
      frameCallbacks.clear();
    },

    onFrame(cb: (stats: unknown) => void): () => void {
      frameCallbacks.add(cb);
      return () => {
        frameCallbacks.delete(cb);
      };
    },
  };
}
