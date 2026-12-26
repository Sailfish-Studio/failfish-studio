/**
 * 项目管理器：新建/打开/保存/检索/回收站/最近列表/.ffpack 导入导出。
 * 持久化通过 detectStorage()（OPFS 优先，IndexedDB 兜底）。
 *
 * 与 core 的 pack API（buildPack/parsePack/serializePack）约定：
 * core 正在并行开发这些导出，此处不做编译期依赖——运行期经命名空间探测取用；
 * 未就绪时 importPack/exportPack 返回可读中文错误（功能随 core 就绪自动生效）。
 */
import * as coreNs from '@failfish-studio/core';
import type { ProjectDoc, ProjectKind } from '@failfish-studio/core';
import { detectStorage } from './storage';
import type { ProjectRecord, ProjectStorage } from './storage';
import { createFromTemplate } from './templates';

const RECENTS_KEY = 'ff-recents';
const RECENTS_LIMIT = 10;

const coreApi = coreNs as unknown as Record<string, unknown>;

/** 运行期取 core 导出函数（并行开发中的 pack API 鸭子类型探测） */
function coreFn(name: string): ((...args: unknown[]) => unknown) | null {
  const fn = coreApi[name];
  return typeof fn === 'function' ? (fn as (...args: unknown[]) => unknown) : null;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function toDoc(v: unknown): ProjectDoc | null {
  if (!isPlainObject(v)) return null;
  if (typeof v.id !== 'string' || !isPlainObject(v.nodes)) return null;
  return v as unknown as ProjectDoc;
}

function makeRecord(doc: ProjectDoc, thumbBlob?: Blob): ProjectRecord {
  const now = Date.now();
  return {
    id: doc.id,
    name: doc.name,
    kind: doc.kind,
    description: doc.description,
    updatedAt: now,
    createdAt: now,
    tags: [],
    trashed: false,
    ...(thumbBlob ? { thumbBlob } : {}),
  };
}

/** 从文档内嵌字节（AssetEntry.data）收集资产映射 */
export function collectDocAssets(doc: ProjectDoc): Map<string, Uint8Array> {
  const assets = new Map<string, Uint8Array>();
  for (const [id, entry] of Object.entries(doc.assets)) {
    if (entry?.data instanceof Uint8Array) assets.set(id, entry.data);
  }
  return assets;
}

/** 舞台画布 → PNG Blob（同步实现：dataURL → 二进制） */
export function captureThumbFromCanvas(canvas: HTMLCanvasElement): Blob | null {
  try {
    const dataUrl = canvas.toDataURL('image/png');
    const comma = dataUrl.indexOf(',');
    if (comma < 0) return null;
    const binary = atob(dataUrl.slice(comma + 1));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type: 'image/png' });
  } catch {
    return null;
  }
}

export type ImportPackResult = { ok: true; record: ProjectRecord } | { ok: false; issues: string[] };

export interface ExportPackResult {
  filename: string;
  content: string;
}

class ProjectManager {
  private storagePromise: Promise<ProjectStorage> | null = null;
  private savedListeners = new Set<(docId: string) => void>();

  private getStorage(): Promise<ProjectStorage> {
    this.storagePromise ??= Promise.resolve(detectStorage());
    return this.storagePromise;
  }

  /** 新建项目：模板创建 → 落盘 → 记入最近 */
  async create(kind: ProjectKind, name: string): Promise<ProjectRecord> {
    const doc = createFromTemplate(kind, name);
    const record = makeRecord(doc);
    const storage = await this.getStorage();
    await storage.write(record, { doc, assets: new Map() });
    this.addRecent(record);
    return record;
  }

  /** 打开项目：返回文档与字节资产；不存在返回 null */
  async open(id: string): Promise<{ doc: ProjectDoc; assets: Map<string, Uint8Array> } | null> {
    const storage = await this.getStorage();
    const payload = await storage.read(id);
    if (!payload) return null;
    const record = (await storage.list()).find((r) => r.id === id);
    if (record) this.addRecent(record);
    return payload;
  }

  /**
   * 保存当前文档。成功后触发 onSaved 监听（apps 订阅后清除 project-store 的
   * dirty 标记，或调用 projectActions.markSaved()）。
   */
  async save(
    doc: ProjectDoc,
    assets?: Map<string, Uint8Array>,
    thumbCanvas?: HTMLCanvasElement,
  ): Promise<void> {
    const storage = await this.getStorage();
    const existing = (await storage.list()).find((r) => r.id === doc.id) ?? null;
    const thumbBlob = thumbCanvas
      ? (captureThumbFromCanvas(thumbCanvas) ?? existing?.thumbBlob)
      : existing?.thumbBlob;
    const record: ProjectRecord = existing
      ? {
          ...existing,
          name: doc.name,
          kind: doc.kind,
          description: doc.description,
          updatedAt: Date.now(),
          trashed: false,
          ...(thumbBlob ? { thumbBlob } : {}),
        }
      : makeRecord(doc, thumbBlob);
    await storage.write(record, { doc, assets: assets ?? collectDocAssets(doc) });
    this.addRecent(record);
    for (const listener of this.savedListeners) {
      try {
        listener(doc.id);
      } catch {
        // 保存成功的通知回调异常不影响保存本身
      }
    }
  }

  /** 订阅保存完成事件；返回退订函数 */
  onSaved(listener: (docId: string) => void): () => void {
    this.savedListeners.add(listener);
    return () => {
      this.savedListeners.delete(listener);
    };
  }

  /** 全部项目记录（含回收站），按更新时间倒序 */
  async listAll(): Promise<ProjectRecord[]> {
    const storage = await this.getStorage();
    return (await storage.list()).sort((a, b) => b.updatedAt - a.updatedAt);
  }

  /** 名称/描述/标签全文检索（不含回收站） */
  async search(text: string): Promise<ProjectRecord[]> {
    const q = text.trim().toLowerCase();
    const all = await this.listAll();
    if (q.length === 0) return all.filter((r) => !r.trashed);
    return all.filter((r) => {
      if (r.trashed) return false;
      return (
        r.name.toLowerCase().includes(q) ||
        r.description.toLowerCase().includes(q) ||
        r.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }

  /** 按标签筛选（不含回收站） */
  async byTag(tag: string): Promise<ProjectRecord[]> {
    const all = await this.listAll();
    return all.filter((r) => !r.trashed && r.tags.includes(tag));
  }

  private async setTrashed(id: string, trashed: boolean): Promise<void> {
    const storage = await this.getStorage();
    const record = (await storage.list()).find((r) => r.id === id);
    if (!record || record.trashed === trashed) return;
    const payload = await storage.read(id);
    if (!payload) return;
    await storage.write({ ...record, trashed, updatedAt: Date.now() }, payload);
  }

  async toggleTrash(id: string): Promise<void> {
    const storage = await this.getStorage();
    const record = (await storage.list()).find((r) => r.id === id);
    if (!record) return;
    await this.setTrashed(id, !record.trashed);
  }

  async restore(id: string): Promise<void> {
    await this.setTrashed(id, false);
  }

  /** 永久删除（同时从最近列表移除） */
  async deleteForever(id: string): Promise<void> {
    const storage = await this.getStorage();
    await storage.remove(id);
    this.removeRecent(id);
  }

  // ---------- 最近列表（localStorage，上限 10） ----------

  recents(): ProjectRecord[] {
    if (typeof localStorage === 'undefined') return [];
    try {
      const raw = localStorage.getItem(RECENTS_KEY);
      if (!raw) return [];
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      const out: ProjectRecord[] = [];
      for (const item of parsed) {
        if (!isPlainObject(item)) continue;
        const r = item as Record<string, unknown>;
        if (typeof r.id !== 'string') continue;
        out.push({
          id: r.id,
          name: typeof r.name === 'string' ? r.name : '(未命名)',
          kind: r.kind === '2d' || r.kind === '3d' || r.kind === 'blank' ? r.kind : 'blank',
          description: typeof r.description === 'string' ? r.description : '',
          updatedAt: typeof r.updatedAt === 'number' ? r.updatedAt : 0,
          createdAt: typeof r.createdAt === 'number' ? r.createdAt : 0,
          tags: Array.isArray(r.tags) ? r.tags.filter((t): t is string => typeof t === 'string') : [],
          trashed: r.trashed === true,
        });
      }
      return out.slice(0, RECENTS_LIMIT);
    } catch {
      return [];
    }
  }

  private addRecent(record: ProjectRecord): void {
    if (typeof localStorage === 'undefined') return;
    const list = this.recents().filter((r) => r.id !== record.id);
    const { thumbBlob, ...plain } = record; // Blob 不可 JSON 序列化，剥离
    void thumbBlob;
    list.unshift(plain);
    try {
      localStorage.setItem(RECENTS_KEY, JSON.stringify(list.slice(0, RECENTS_LIMIT)));
    } catch {
      // 写入失败静默忽略
    }
  }

  private removeRecent(id: string): void {
    if (typeof localStorage === 'undefined') return;
    const list = this.recents().filter((r) => r.id !== id);
    try {
      localStorage.setItem(RECENTS_KEY, JSON.stringify(list));
    } catch {
      // 写入失败静默忽略
    }
  }

  // ---------- .ffpack 导入 / 导出 ----------

  /**
   * 导入 .ffpack 文件：core 的 parsePack（鸭子类型探测）。
   * 失败时返回可读中文 issues，绝不抛出。
   */
  async importPack(file: File): Promise<ImportPackResult> {
    let text: string;
    try {
      text = await file.text();
    } catch (err) {
      return { ok: false, issues: [`读取文件失败：${errorMessage(err)}`] };
    }
    const parsePack = coreFn('parsePack');
    if (!parsePack) {
      return { ok: false, issues: ['核心包尚未提供 parsePack，暂时无法导入 .ffpack 文件'] };
    }
    let parsed: unknown;
    try {
      parsed = parsePack(text);
    } catch (err) {
      return { ok: false, issues: [`解析失败：${errorMessage(err)}`] };
    }
    if (!isPlainObject(parsed)) {
      return { ok: false, issues: ['.ffpack 内容无法识别（不是有效的 pack 结构）'] };
    }
    // core parsePack 形状：{ pack?: ResourcePack; issues: string[] }
    const issues = Array.isArray(parsed.issues) ? parsed.issues.map((s) => String(s)) : [];
    const pack = isPlainObject(parsed.pack) ? parsed.pack : null;
    if (!pack || issues.length > 0) {
      return { ok: false, issues: issues.length > 0 ? issues : ['pack 结构校验未通过'] };
    }
    const packToDoc = coreFn('packToDoc');
    if (!packToDoc) {
      return { ok: false, issues: ['核心包尚未提供 packToDoc，暂时无法导入 .ffpack 文件'] };
    }
    let converted: unknown;
    try {
      converted = packToDoc(pack);
    } catch (err) {
      return { ok: false, issues: [`工程文档重建失败：${errorMessage(err)}`] };
    }
    if (!isPlainObject(converted) || !Array.isArray((converted as { issues?: unknown[] }).issues)) {
      return { ok: false, issues: ['packToDoc 返回结构无法识别'] };
    }
    const docIssues = ((converted as { issues: unknown[] }).issues).map((s) => String(s));
    const doc = toDoc((converted as { doc?: unknown }).doc);
    if (!doc || docIssues.length > 0) {
      return { ok: false, issues: docIssues.length > 0 ? docIssues : ['pack 中的工程文档缺少 id/nodes，结构无效'] };
    }
    // pack 内字节 → assets Map
    const assets = new Map<string, Uint8Array>();
    const packAssets = Array.isArray((pack as { assets?: unknown }).assets) ? (pack as { assets: unknown[] }).assets : [];
    const base64ToBytes = coreFn('base64ToBytes');
    for (const entry of packAssets) {
      if (!isPlainObject(entry) || typeof entry.id !== 'string' || typeof entry.data !== 'string') continue;
      let bytes: Uint8Array | null = null;
      if (base64ToBytes) {
        try {
          const out = base64ToBytes(entry.data);
          if (out instanceof Uint8Array) bytes = out;
        } catch {
          bytes = null;
        }
      }
      if (bytes) assets.set(entry.id, bytes);
    }
    try {
      const record = makeRecord(doc);
      const storage = await this.getStorage();
      await storage.write(record, { doc, assets });
      this.addRecent(record);
      return { ok: true, record };
    } catch (err) {
      return { ok: false, issues: [`保存导入的项目失败：${errorMessage(err)}`] };
    }
  }

  /**
   * 导出 .ffpack：buildPack + serializePack（鸭子类型探测）。
   * core 未就绪时抛出可读错误（apps 捕获后 toast）。
   */
  exportPack(doc: ProjectDoc, assets: Map<string, Uint8Array>): ExportPackResult {
    const buildPack = coreFn('buildPack');
    const serializePack = coreFn('serializePack');
    if (!buildPack || !serializePack) {
      throw new Error('核心包尚未提供 buildPack/serializePack，暂时无法导出 .ffpack');
    }
    // core buildPack(doc, opts?) 从 doc.assets[*].data 取字节：把字节 Map 合并进文档克隆
    const withBytes = structuredClone(doc);
    for (const entry of Object.values(withBytes.assets)) {
      const bytes = assets.get(entry.id);
      if (bytes) entry.data = bytes;
    }
    const pack = buildPack(withBytes);
    const content = serializePack(pack);
    if (typeof content !== 'string') {
      throw new Error('serializePack 未返回字符串内容');
    }
    const safeName = (doc.name || 'project').replace(/[\\/:*?"<>|]/g, '_');
    return { filename: `${safeName}.ffpack`, content };
  }

  captureThumb(canvas: HTMLCanvasElement): Blob | null {
    return captureThumbFromCanvas(canvas);
  }
}

export const projectManager = new ProjectManager();
