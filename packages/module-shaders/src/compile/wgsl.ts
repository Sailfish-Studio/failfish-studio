/**
 * WebGPU / WGSL 编译路径。
 *
 * WebGPU 类型不在 TS DOM lib 内（需要 @webgpu/types），这里按结构定义最小接口
 * （GPUDeviceLike / GPUCompilationInfoLike），配合 unknown 收窄 —— 不引入新依赖，
 * node 环境与不支持 WebGPU 的浏览器都安全走「不可用」分支。
 *
 * - detectWebGPU()：浏览器是否存在 navigator.gpu。
 * - compileWGSL(device, code)：createShaderModule + getCompilationInfo（特征检测 +
 *   try/catch）；错误经 compilationInfo 的 messages（line_number/column_number，
 *   WebGPU 为 0 起、+1 映射到 1 起行列）。
 * - PipelineCache：IndexedDB 持久化源码 hash → { 源码, 校验状态 }。
 *   注意：WebGL program / WebGPU pipeline 对象本身不可结构化存储，
 *   v1 缓存的是「源与验证状态」，命中时跳过重复的编译验证（或提示曾验证通过），
 *   不缓存编译产物对象。
 */

export interface WgslError {
  line: number;
  column: number;
  message: string;
}

export type CompileWgslResult = { ok: true; module: unknown } | { ok: false; errors: WgslError[] };

/** GPUDevice 最小结构面（结构兼容浏览器 GPUDevice） */
export interface GPUDeviceLike {
  createShaderModule(descriptor: { code: string }): GPUShaderModuleLike;
}

export interface GPUShaderModuleLike {
  compilationInfo?(): Promise<GPUCompilationInfoLike>;
}

export interface GPUCompilationInfoLike {
  messages: readonly {
    type?: number | string;
    lineNum?: number;
    linePos?: number;
    message: string;
  }[];
}

/** 当前环境是否可用 WebGPU（navigator.gpu 存在即视为可用；真实能力以请求结果为准）。 */
export function detectWebGPU(): boolean {
  try {
    if (typeof navigator === 'undefined') return false;
    return typeof (navigator as { gpu?: unknown }).gpu === 'object' && (navigator as { gpu?: unknown }).gpu !== null;
  } catch {
    return false;
  }
}

/**
 * 编译 WGSL（createShaderModule + compilationInfo）。
 * 无 compilationInfo（旧实现/不支持）时仅依赖异常路径；无 WebGPU 时返回可读错误。
 */
export async function compileWGSL(device: unknown, code: string): Promise<CompileWgslResult> {
  if (!detectWebGPU()) {
    return { ok: false, errors: [{ line: 0, column: 0, message: 'WebGPU 不可用（当前环境未提供 navigator.gpu）' }] };
  }
  if (typeof device !== 'object' || device === null || typeof (device as GPUDeviceLike).createShaderModule !== 'function') {
    return { ok: false, errors: [{ line: 0, column: 0, message: '传入的不是有效的 GPUDevice' }] };
  }
  try {
    const gpu = device as GPUDeviceLike;
    const shaderModule = gpu.createShaderModule({ code });
    const info = shaderModule.compilationInfo !== undefined ? await shaderModule.compilationInfo() : null;
    const errors: WgslError[] = [];
    if (info !== null && Array.isArray(info.messages)) {
      for (const msg of info.messages) {
        if (msg.type === 'error' || msg.type === 1) {
          errors.push({
            line: (msg.lineNum ?? 0) + 1, // WebGPU 0 起 → 1 起
            column: (msg.linePos ?? 0) + 1,
            message: msg.message,
          });
        }
      }
    }
    if (errors.length > 0) return { ok: false, errors };
    return { ok: true, module: shaderModule };
  } catch (err) {
    return { ok: false, errors: [{ line: 0, column: 0, message: `WGSL 编译失败：${err instanceof Error ? err.message : String(err)}` }] };
  }
}

// ---------- PipelineCache（IndexedDB：源码 hash → 源与验证状态） ----------

export interface PipelineCacheEntry {
  /** 着色器源码（vertex+fragment / wgsl 拼合后）的 FNV-1a 32 位 hash（十六进制） */
  hash: string;
  /** 源码（v1 直接存源；用于命中比对） */
  source: string;
  /** 上次验证状态与时间戳 */
  status: 'ok' | 'error' | 'unverified';
  updatedAt: number;
  /** 可读的错误摘要（status 'error' 时） */
  message?: string;
}

const DB_NAME = 'ffshaders-pipeline-cache';
const STORE_NAME = 'pipelines';
const DB_VERSION = 1;

type MinimalIDBRequest<T> = { result: T; onsuccess: ((ev: unknown) => void) | null; onerror: ((ev: unknown) => void) | null };

interface PipelineCacheStore {
  get(key: string): Promise<PipelineCacheEntry | undefined>;
  put(key: string, value: PipelineCacheEntry): Promise<void>;
}

function openDb(): Promise<PipelineCacheStore | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = (): void => {
        const db = request.result as unknown as { createObjectStore(name: string): void };
        try {
          db.createObjectStore(STORE_NAME);
        } catch {
          // 重复创建（并发打开）忽略
        }
      };
      request.onsuccess = (): void => {
        const db = request.result as unknown as {
          transaction(store: string, mode: string): { objectStore(name: string): unknown };
        };
        resolve({
          get(key: string): Promise<PipelineCacheEntry | undefined> {
            const store = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME) as {
              get(k: string): MinimalIDBRequest<PipelineCacheEntry | undefined>;
            };
            return wrapRequest(store.get(key));
          },
          put(key: string, value: PipelineCacheEntry): Promise<void> {
            const store = db.transaction(STORE_NAME, 'readwrite').objectStore(STORE_NAME) as {
              put(v: PipelineCacheEntry, k: string): MinimalIDBRequest<unknown>;
            };
            return wrapRequest(store.put(value, key)).then(() => undefined);
          },
        });
      };
      request.onerror = (): void => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function wrapRequest<T>(req: MinimalIDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = (): void => resolve(req.result);
    req.onerror = (): void => reject(new Error('IndexedDB 请求失败'));
  });
}

/** 源码 FNV-1a 32 位 hash（hex，无外部依赖；命中判定用途而非安全用途）。 */
export function hashSource(source: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < source.length; i++) {
    h ^= source.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/**
 * 管线缓存（v1：缓存源与验证状态，不缓存管线对象 —— WebGLProgram/GPUPipeline
 * 不可结构化存储，重建由编译路径完成）。
 * IndexedDB 不可用（隐私模式 / node）时内存降级，功能不破坏。
 */
export class PipelineCache {
  private memory = new Map<string, PipelineCacheEntry>();
  private db: PipelineCacheStore | null = null;
  private dbReady: Promise<void>;

  constructor() {
    this.dbReady = openDb().then((db) => {
      this.db = db;
    });
  }

  /** 写入/覆盖缓存条目。 */
  async save(source: string, status: PipelineCacheEntry['status'], message?: string): Promise<PipelineCacheEntry> {
    const entry: PipelineCacheEntry = {
      hash: hashSource(source),
      source,
      status,
      updatedAt: Date.now(),
      message,
    };
    this.memory.set(entry.hash, entry);
    try {
      await this.dbReady;
      await this.db?.put(entry.hash, entry);
    } catch {
      // 持久化失败：内存缓存仍生效
    }
    return entry;
  }

  /** 命中查询（源一致才算命中；未命中返回 null）。 */
  async lookup(source: string): Promise<PipelineCacheEntry | null> {
    await this.dbReady;
    const hash = hashSource(source);
    const mem = this.memory.get(hash);
    if (mem !== undefined && mem.source === source) return mem;
    try {
      const stored = await this.db?.get(hash);
      if (stored !== undefined && stored.source === source) {
        this.memory.set(hash, stored);
        return stored;
      }
    } catch {
      // 读取失败按未命中处理
    }
    return null;
  }
}
