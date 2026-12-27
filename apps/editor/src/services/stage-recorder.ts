/**
 * 舞台录制服务：canvas.captureStream + MediaRecorder 封装（webm，vp9 → vp8 → 默认）。
 *
 * - StageRecorder.isSupported()：环境探测（无 MediaRecorder / captureStream → false，
 *   面板据此禁用按钮并说明）。
 * - start(canvas, fps)：开流、按秒收块（ondataavailable）、250ms 状态回调（时长计时）；
 *   不可用/失败返回可读中文错误（不抛异常）。
 * - stop()：收尾并返回 { blob, durationMs }；未在录制时同样返回中文错误。
 * - downloadRecording(blob, filename)：Blob URL + a[download] 下载，10s 后 revoke。
 * - stageRecorder 单例：舞台面板与 vm 'stopped' 自动收尾共用。
 * 录制中 UI 样式（呼吸红点 / mm:ss 时长徽标）随本服务注入（ff-stagepanel__rec-*）。
 */

export interface RecorderState {
  active: boolean;
  elapsedMs: number;
}

export type StageRecorderStartResult = { ok: true } | { ok: false; error: string };
export type StageRecorderStopResult =
  | { ok: true; blob: Blob; durationMs: number }
  | { ok: false; error: string };

/** mime 优先级：vp9 → vp8 → 默认（让浏览器自选容器） */
const MIME_CANDIDATES: readonly string[] = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
const DEFAULT_BITRATE = 8_000_000;
const TICK_MS = 250;

function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function pickMime(): string | undefined {
  for (const mime of MIME_CANDIDATES) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    } catch {
      // isTypeSupported 异常的环境：继续尝试下一候选
    }
  }
  return undefined;
}

/** 毫秒 → m:ss */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export class StageRecorder {
  private recorder: MediaRecorder | null = null;
  private stream: MediaStream | null = null;
  private chunks: Blob[] = [];
  private startedAt = 0;
  private timer = 0;
  /** 录制状态回调（start/stop 即时 + 每 250ms 时长计时） */
  onStateChange: ((state: RecorderState) => void) | null = null;

  /** 当前环境是否支持舞台录制。 */
  static isSupported(): boolean {
    return (
      typeof MediaRecorder !== 'undefined' &&
      typeof HTMLCanvasElement !== 'undefined' &&
      typeof HTMLCanvasElement.prototype.captureStream === 'function'
    );
  }

  get active(): boolean {
    return this.recorder !== null && this.recorder.state !== 'inactive';
  }

  get elapsedMs(): number {
    return this.active && this.startedAt > 0 ? Date.now() - this.startedAt : 0;
  }

  /** 开始录制舞台画布；失败（含环境不支持）返回可读中文错误。 */
  start(canvas: HTMLCanvasElement, fps: number, bitrate = DEFAULT_BITRATE): StageRecorderStartResult {
    if (this.active) return { ok: false, error: '已有录制进行中，请先停止当前录制' };
    if (typeof MediaRecorder === 'undefined') return { ok: false, error: '当前浏览器不支持录制（缺少 MediaRecorder）' };
    if (typeof canvas.captureStream !== 'function') {
      return { ok: false, error: '当前浏览器不支持画布捕获（缺少 captureStream）' };
    }
    const clampedFps = Math.max(1, Math.min(120, Math.round(fps) || 30));
    let stream: MediaStream | null = null;
    try {
      stream = canvas.captureStream(clampedFps);
      const mime = pickMime();
      const recorder =
        mime !== undefined
          ? new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: bitrate })
          : new MediaRecorder(stream, { videoBitsPerSecond: bitrate });
      recorder.ondataavailable = (e: BlobEvent): void => {
        if (e.data.size > 0) this.chunks.push(e.data);
      };
      recorder.start(1000); // 每秒收块，长录制不依赖 stop 一次性吐出
      this.recorder = recorder;
      this.stream = stream;
      this.chunks = [];
      this.startedAt = Date.now();
    } catch (err) {
      if (stream !== null) for (const track of stream.getTracks()) track.stop();
      return { ok: false, error: `录制启动失败：${errMessage(err)}` };
    }
    this.timer = window.setInterval(() => this.notify(), TICK_MS);
    this.notify();
    return { ok: true };
  }

  /** 停止录制并汇总；未在录制时返回中文错误。 */
  async stop(): Promise<StageRecorderStopResult> {
    const recorder = this.recorder;
    if (recorder === null || recorder.state === 'inactive') {
      this.cleanup();
      return { ok: false, error: '当前没有进行中的录制' };
    }
    const durationMs = Math.max(0, Date.now() - this.startedAt);
    return await new Promise<StageRecorderStopResult>((resolve) => {
      recorder.onstop = () => {
        const blob = new Blob(this.chunks, { type: recorder.mimeType || 'video/webm' });
        this.cleanup();
        resolve({ ok: true, blob, durationMs });
      };
      recorder.onerror = () => {
        this.cleanup();
        resolve({ ok: false, error: '录制过程中发生错误，已中止' });
      };
      try {
        recorder.stop();
      } catch (err) {
        this.cleanup();
        resolve({ ok: false, error: `录制停止失败：${errMessage(err)}` });
      }
    });
  }

  private notify(): void {
    this.onStateChange?.({ active: this.active, elapsedMs: this.elapsedMs });
  }

  private cleanup(): void {
    if (this.timer !== 0) {
      window.clearInterval(this.timer);
      this.timer = 0;
    }
    if (this.stream !== null) {
      for (const track of this.stream.getTracks()) track.stop();
      this.stream = null;
    }
    this.recorder = null;
    this.chunks = [];
    this.startedAt = 0;
    this.notify();
  }
}

/** 舞台录制单例（面板按钮与 vm 'stopped' 自动收尾共用）。 */
export const stageRecorder = new StageRecorder();

/** 下载录制文件（Blob URL + a[download]，10s 后 revoke）。 */
export function downloadRecording(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// ---------- 样式（录制按钮 / 呼吸红点 / 时长徽标） ----------

export const STAGE_RECORDER_CSS = `
.ff-stagepanel__rec { display: inline-flex; align-items: center; gap: 4px; }
.ff-stagepanel__rec-btn { color: var(--ff-danger); }
.ff-stagepanel__rec-time {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: var(--ff-font-size-xs);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--ff-danger);
  background: var(--ff-surface);
  border: 1px solid var(--ff-border);
  border-radius: var(--ff-radius-sm);
  padding: 1px 8px;
}
.ff-stagepanel__rec-dot {
  width: 8px;
  height: 8px;
  border-radius: var(--ff-radius-full);
  background: var(--ff-danger);
  animation: ff-rec-pulse 1.4s ease-in-out infinite;
}
@keyframes ff-rec-pulse {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.35; transform: scale(0.8); }
}
`;

let stylesInstalled = false;

/** 幂等注入录制 UI 样式（StagePanel 首次挂载时调用）。 */
export function installRecorderStyles(): void {
  if (stylesInstalled || typeof document === 'undefined') return;
  if (document.querySelector("style[data-ff-stage-recorder-styles]") !== null) {
    stylesInstalled = true;
    return;
  }
  const style = document.createElement('style');
  style.setAttribute('data-ff-stage-recorder-styles', '');
  style.textContent = STAGE_RECORDER_CSS;
  document.head.appendChild(style);
  stylesInstalled = true;
}
