/**
 * GPUDevice 模块级单例服务（ShaderEditorPanel 挂载时初始化，真实 WGSL 编译用）。
 *
 * - 状态机：idle →（detectWebGPU 通过）requesting → ready{device}；
 *   adapter 为 null / 请求抛错 → failed（可重试）；设备丢失（lost Promise 结算）
 *   → lost（清空单例，可重试）；detectWebGPU 不通过 → unsupported（终态）。
 * - 单例为模块级：面板卸载不销毁（跨面板实例复用），仅页面刷新自然释放
 *   （WebGPU 规范无显式 device.destroy 生命周期要求，设备随页面回收）。
 * - 面板经 subscribeGpuDevice 订阅状态变化（含 lost 异步通知）；
 *   failed / lost 由用户点「重试初始化」显式重试，不自动轮询。
 * - 纯逻辑（isWgslCompilable / wgslDegradedNotice）独立导出，node 测试直测
 *   （见 test/shaders.spec.ts「GPUDevice 单例服务」）。
 */

import { detectWebGPU, type GPUDeviceLike } from '../compile/wgsl';

/** 面板持有的设备结构面：createShaderModule（compileWGSL）+ lost（丢失通知）。 */
export interface PanelGpuDevice extends GPUDeviceLike {
  /** WebGPU 规范：设备不可恢复丢失时结算（带 GPUDeviceLostInfo reason）。 */
  readonly lost?: Promise<unknown>;
}

interface GpuAdapterLike {
  requestDevice(): Promise<PanelGpuDevice>;
}

interface NavigatorGpuLike {
  requestAdapter(): Promise<GpuAdapterLike | null>;
}

export type GpuDeviceState =
  /** 未初始化（面板尚未挂载 / 未发起请求）。 */
  | { status: 'idle' }
  /** 适配器 / 设备请求中。 */
  | { status: 'requesting' }
  /** 就绪：device 可用于 compileWGSL。 */
  | { status: 'ready'; device: PanelGpuDevice }
  /** 浏览器不支持 WebGPU（detectWebGPU 不通过，终态）。 */
  | { status: 'unsupported' }
  /** 请求失败（adapter null / 抛错）：可重试。 */
  | { status: 'failed' }
  /** 设备丢失（lost 结算）：单例已清空，可重试。 */
  | { status: 'lost' };

/** ready 态的具体形状（类型收窄用）。 */
export type GpuDeviceReady = Extract<GpuDeviceState, { status: 'ready' }>;

/**
 * 纯逻辑：当前是否可走真实 WGSL 编译（有设备即编译；无设备走仅保存路径）。
 * 同时作类型收窄谓词：true 分支拿到 device。
 */
export function isWgslCompilable(state: GpuDeviceState): state is GpuDeviceReady {
  return state.status === 'ready';
}

/** 纯逻辑：降级提示文案（可编译时 null）。 */
export function wgslDegradedNotice(state: GpuDeviceState): string | null {
  switch (state.status) {
    case 'ready':
      return null;
    case 'idle':
    case 'requesting':
      return 'WebGPU 设备初始化中：WGSL 暂仅保存，稍候可编译';
    case 'unsupported':
      return '浏览器不支持 WebGPU：WGSL 仅保存不编译';
    case 'failed':
      return 'WebGPU 设备初始化失败，WGSL 仅保存不编译';
    case 'lost':
      return 'WebGPU 设备已丢失，WGSL 仅保存不编译';
  }
}

type Listener = () => void;

let state: GpuDeviceState = { status: 'idle' };
let inFlight: Promise<GpuDeviceState> | null = null;
const listeners = new Set<Listener>();

/** 读取当前单例状态（面板渲染与编译按钮决策用）。 */
export function getGpuDeviceState(): GpuDeviceState {
  return state;
}

/** 订阅状态变化（设备丢失等异步转移）；返回退订函数。卸载只退订、不销毁单例。 */
export function subscribeGpuDevice(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function setState(next: GpuDeviceState): void {
  state = next;
  inFlight = null;
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch {
      // 订阅方异常不冒泡到设备服务
    }
  }
}

async function requestDevice(): Promise<GpuDeviceState> {
  if (!detectWebGPU()) {
    setState({ status: 'unsupported' });
    return state;
  }
  const gpu = (navigator as { gpu?: unknown }).gpu;
  if (typeof gpu !== 'object' || gpu === null || typeof (gpu as NavigatorGpuLike).requestAdapter !== 'function') {
    setState({ status: 'failed' });
    return state;
  }
  setState({ status: 'requesting' });
  try {
    const adapter = await (gpu as NavigatorGpuLike).requestAdapter();
    if (adapter === null || typeof adapter.requestDevice !== 'function') {
      setState({ status: 'failed' });
      return state;
    }
    const device = await adapter.requestDevice();
    if (typeof device.createShaderModule !== 'function') {
      setState({ status: 'failed' });
      return state;
    }
    // 设备丢失：lost 结算后清空单例（仅当仍是这台设备），面板提示 + 可重试。
    const lost = device.lost;
    if (lost !== undefined && typeof lost.then === 'function') {
      void lost.then(
        () => {
          if (state.status === 'ready' && state.device === device) setState({ status: 'lost' });
        },
        () => {
          if (state.status === 'ready' && state.device === device) setState({ status: 'lost' });
        },
      );
    }
    setState({ status: 'ready', device });
    return state;
  } catch {
    // try/catch 全包：adapter / device 请求任一环节抛错都归为 failed（可重试）
    setState({ status: 'failed' });
    return state;
  }
}

/**
 * 初始化（幂等）：idle 发起请求；requesting 复用在途请求；ready 直接复用单例；
 * failed / lost / unsupported 不自动重试（由 retryGpuDevice 显式触发，
 * 避免面板反复挂载时对失败请求自动轰炸）。
 */
export function initGpuDevice(): Promise<GpuDeviceState> {
  if (state.status === 'ready') return Promise.resolve(state);
  if (state.status === 'requesting') return inFlight ?? Promise.resolve(state);
  if (state.status !== 'idle') return Promise.resolve(state);
  inFlight = requestDevice();
  return inFlight;
}

/** 显式重试（面板「重试初始化」按钮）：failed / lost / unsupported 重新发起请求。 */
export function retryGpuDevice(): Promise<GpuDeviceState> {
  if (state.status === 'ready' || state.status === 'requesting') return Promise.resolve(state);
  inFlight = requestDevice();
  return inFlight;
}

/** 仅测试用：重置模块级单例（正常运行无调用方；页面刷新等价于自然重置）。 */
export function resetGpuDeviceForTest(): void {
  state = { status: 'idle' };
  inFlight = null;
  listeners.clear();
}
