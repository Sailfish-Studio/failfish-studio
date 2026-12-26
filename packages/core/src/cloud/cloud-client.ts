/**
 * 云变量客户端（TurboWarp/Scratch 云变量协议：JSON over WebSocket）。
 * - 握手：连接后发送 {"method":"handshake","project_id":...,"user":...}
 * - set：{"method":"set","name":"☁ xxx","value":"123"}（仅数字值，字符串化）
 * - 服务端消息以 \n 分隔 JSON 批量下发
 * - close code 4000~4006 映射可读中文错误
 * - 单次重试；无 UI 依赖；任何失败都不抛出
 */
import type { Value } from '../project/model';

export type CloudClientState = 'idle' | 'connecting' | 'connected' | 'closed' | 'error';

export interface CloudChange {
  readonly name: string;
  readonly value: number;
}

export interface CloudClientOptions {
  /** 云变量服务器 wss 地址（如 wss://clouddata.turbowarp.org） */
  readonly url: string;
  readonly projectId: string;
  readonly username: string;
}

/** close code → 可读中文（TurboWarp 云变量服务器约定） */
export const CLOUD_CLOSE_CODE_MESSAGES: Readonly<Record<number, string>> = {
  4000: '云变量服务器要求登录（未验证用户不能使用云变量）',
  4001: '用户名不合法',
  4002: '没有该项目的云变量访问权限',
  4003: '连接过于频繁，请稍后再试',
  4004: '项目不存在或未开启云变量',
  4005: '连接已被服务器关闭（超时）',
  4006: '云变量协议错误',
};

export class CloudClient {
  state: CloudClientState = 'idle';
  /** 连接状态回调 */
  onStatus?: (state: CloudClientState, message?: string) => void;
  /** 收到其他端的云变量变化 */
  onChange?: (change: CloudChange) => void;
  /** 非法调用 set 等原因回调 */
  onError?: (message: string) => void;

  private readonly opts: CloudClientOptions;
  private ws: WebSocket | null = null;
  private retried = false;
  private userClosed = false;

  constructor(opts: CloudClientOptions) {
    this.opts = opts;
  }

  connect(): void {
    if (this.state === 'connecting' || this.state === 'connected') return;
    if (typeof WebSocket === 'undefined') {
      this.fail('当前环境不支持 WebSocket');
      return;
    }
    this.state = 'connecting';
    this.notifyStatus();
    let ws: WebSocket;
    try {
      ws = new WebSocket(this.opts.url);
    } catch (err) {
      this.fail(`无法创建连接: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    this.ws = ws;
    this.userClosed = false;
    ws.onopen = () => {
      if (ws !== this.ws) return;
      this.send(JSON.stringify({ method: 'handshake', project_id: String(this.opts.projectId), user: String(this.opts.username) }));
      this.state = 'connected';
      this.notifyStatus();
    };
    ws.onmessage = (ev: MessageEvent) => {
      if (ws !== this.ws) return;
      if (typeof ev.data === 'string') this.handleMessage(ev.data);
    };
    ws.onerror = () => {
      // onerror 后必有 onclose，统一在 onclose 处理
    };
    ws.onclose = (ev: CloseEvent) => {
      if (ws !== this.ws) return;
      this.ws = null;
      this.handleClose(ev.code, ev.reason);
    };
  }

  /**
   * 设置云变量。名称必须以 ☁ 开头，值只能是数字（number 或数字字符串）；
   * 非法调用直接 no-op 并回调 onError（可读原因），失败不抛出。
   */
  set(name: string, value: number | string): void {
    if (!name.startsWith('☁')) {
      this.onError?.('云变量名必须以 ☁ 开头');
      return;
    }
    const num = typeof value === 'number' ? value : Number(value.trim());
    if (!Number.isFinite(num)) {
      this.onError?.('云变量的值只能是数字');
      return;
    }
    if (this.state !== 'connected' || this.ws === null) return;
    this.send(JSON.stringify({ method: 'set', name, value: String(num) }));
  }

  close(): void {
    this.userClosed = true;
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      try {
        ws.close(1000, 'client closed');
      } catch {
        // 忽略关闭异常
      }
    }
    this.state = 'closed';
    this.notifyStatus();
  }

  // ---------- 内部 ----------

  private send(text: string): void {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    try {
      ws.send(text);
    } catch {
      // 发送失败不抛出
    }
  }

  /** 服务端消息：\n 分隔 JSON 批量 */
  private handleMessage(text: string): void {
    for (const line of text.split('\n')) {
      const trimmed = line.trim();
      if (trimmed === '') continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        continue; // 忽略非法行
      }
      if (typeof parsed !== 'object' || parsed === null) continue;
      const msg = parsed as { method?: unknown; name?: unknown; value?: unknown };
      if (msg.method === 'set' && typeof msg.name === 'string') {
        const value = toCloudNumber(msg.value);
        if (value !== null) this.notifyChange({ name: msg.name, value });
      }
    }
  }

  private handleClose(code: number, reason: string): void {
    if (this.userClosed) {
      this.state = 'closed';
      this.notifyStatus();
      return;
    }
    const mapped = CLOUD_CLOSE_CODE_MESSAGES[code];
    if (mapped !== undefined) {
      this.fail(mapped, reason);
      return;
    }
    this.fail(`连接意外关闭（code ${code}${reason ? `: ${reason}` : ''}）`);
  }

  private fail(message: string, detail?: string): void {
    // 单次重试：非用户关闭的失败重连一次
    if (!this.retried) {
      this.retried = true;
      this.state = 'connecting';
      this.notifyStatus(message);
      this.connect();
      return;
    }
    this.state = 'error';
    this.notifyStatus(detail !== undefined && detail !== '' ? `${message}（${detail}）` : message);
  }

  private notifyStatus(message?: string): void {
    try {
      this.onStatus?.(this.state, message);
    } catch {
      // 回调异常不冒泡
    }
  }

  private notifyChange(change: CloudChange): void {
    try {
      this.onChange?.(change);
    } catch {
      // 回调异常不冒泡
    }
  }
}

function toCloudNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const n = Number(value.trim());
    if (Number.isFinite(n)) return n;
  }
  return null;
}

/** 便捷：把 Value 断言为可发送的云变量数值（不合法返回 null） */
export function asCloudValue(value: Value): number | null {
  return toCloudNumber(value);
}
