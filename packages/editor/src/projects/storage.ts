/**
 * 项目持久层：字节资产（Uint8Array）与工程文档分离存取。
 * 首选 OPFS（navigator.storage.getDirectory，目录布局
 * 'failfish-projects/<id>/'：project.json / thumb.png / assets/<assetId>）；
 * OPFS 不可用/运行失败时回退 IndexedDB（db 'failfish'，store 'projects'）。
 * detectStorage() 同步判定能力：无 navigator.storage 的环境直接用 IndexedDB 实现。
 */
import type { ProjectDoc, ProjectKind } from '@failfish-studio/core';

export interface ProjectRecord {
  id: string;
  name: string;
  kind: ProjectKind;
  description: string;
  updatedAt: number;
  createdAt: number;
  tags: string[];
  trashed: boolean;
  /** 缩略图（内存中为 Blob；localStorage 场景由调用方剥离） */
  thumbBlob?: Blob;
}

export interface ProjectPayload {
  doc: ProjectDoc;
  assets: Map<string, Uint8Array>;
}

export interface ProjectStorage {
  list(): Promise<ProjectRecord[]>;
  read(id: string): Promise<ProjectPayload | null>;
  write(record: ProjectRecord, payload: ProjectPayload): Promise<void>;
  remove(id: string): Promise<void>;
}

// ---------- 共用 ----------

interface StoredMeta {
  record: Omit<ProjectRecord, 'thumbBlob'>;
  doc: ProjectDoc;
}

function toStoredMeta(record: ProjectRecord): Omit<ProjectRecord, 'thumbBlob'> {
  const { thumbBlob, ...meta } = record;
  void thumbBlob;
  return meta;
}

function isProjectKind(v: unknown): v is ProjectKind {
  return v === '2d' || v === '3d' || v === 'blank';
}

function toRecord(meta: unknown): ProjectRecord | null {
  if (typeof meta !== 'object' || meta === null) return null;
  const m = meta as Record<string, unknown>;
  if (typeof m.id !== 'string' || !isProjectKind(m.kind) || typeof m.name !== 'string') return null;
  return {
    id: m.id,
    name: m.name,
    kind: m.kind,
    description: typeof m.description === 'string' ? m.description : '',
    updatedAt: typeof m.updatedAt === 'number' ? m.updatedAt : 0,
    createdAt: typeof m.createdAt === 'number' ? m.createdAt : 0,
    tags: Array.isArray(m.tags) ? m.tags.filter((t): t is string => typeof t === 'string') : [],
    trashed: m.trashed === true,
  };
}

function toDoc(v: unknown): ProjectDoc | null {
  if (typeof v !== 'object' || v === null) return null;
  const d = v as Record<string, unknown>;
  if (typeof d.id !== 'string' || typeof d.nodes !== 'object' || d.nodes === null) return null;
  return v as ProjectDoc;
}

// ---------- OPFS ----------

const OPFS_ROOT_DIR = 'failfish-projects';
const META_FILE = 'project.json';
const THUMB_FILE = 'thumb.png';
const ASSETS_DIR = 'assets';

class OpfsProjectStorage implements ProjectStorage {
  private rootDir: FileSystemDirectoryHandle | null = null;
  /** OPFS 初始化失败后的 IndexedDB 降级实例（一经降级不再回头） */
  private idbFallback: ProjectStorage | null = null;

  private requireFallback(): ProjectStorage {
    this.idbFallback ??= new IdbProjectStorage();
    return this.idbFallback;
  }

  /** OPFS 根目录；不可用时降级 IndexedDB 并返回 null */
  private async opfsRoot(): Promise<FileSystemDirectoryHandle | null> {
    if (this.idbFallback) return null;
    if (this.rootDir) return this.rootDir;
    try {
      if (typeof navigator === 'undefined' || typeof navigator.storage?.getDirectory !== 'function') {
        throw new Error('当前环境不支持 OPFS');
      }
      const root = await navigator.storage.getDirectory();
      this.rootDir = await root.getDirectoryHandle(OPFS_ROOT_DIR, { create: true });
      return this.rootDir;
    } catch {
      this.idbFallback = new IdbProjectStorage();
      return null;
    }
  }

  private async writeOpfsFile(
    dir: FileSystemDirectoryHandle,
    name: string,
    data: string | Blob | Uint8Array,
  ): Promise<void> {
    const handle = await dir.getFileHandle(name, { create: true });
    const writable = await handle.createWritable();
    try {
      await writable.write(data as BufferSource);
    } finally {
      await writable.close();
    }
  }

  private async readOpfsFile(dir: FileSystemDirectoryHandle, name: string): Promise<File | null> {
    try {
      const handle = await dir.getFileHandle(name);
      return await handle.getFile();
    } catch {
      return null;
    }
  }

  private async projectDir(id: string, create: boolean): Promise<FileSystemDirectoryHandle | null> {
    const root = await this.opfsRoot();
    if (!root) return null;
    try {
      return await root.getDirectoryHandle(id, { create });
    } catch {
      return null;
    }
  }

  async list(): Promise<ProjectRecord[]> {
    const root = await this.opfsRoot();
    if (!root) return this.requireFallback().list();
    const out: ProjectRecord[] = [];
    try {
      for await (const [name, handle] of root.entries()) {
        if (handle.kind !== 'directory') continue;
        const dir = await this.projectDir(name, false);
        if (!dir) continue;
        const metaFile = await this.readOpfsFile(dir, META_FILE);
        if (!metaFile) continue;
        try {
          const parsed: unknown = JSON.parse(await metaFile.text());
          const record = toRecord((parsed as { record?: unknown })?.record);
          if (!record) continue;
          const thumb = await this.readOpfsFile(dir, THUMB_FILE);
          out.push(thumb ? { ...record, thumbBlob: thumb } : record);
        } catch {
          // 单个项目元数据损坏：跳过，不影响其余项目
        }
      }
    } catch {
      return this.requireFallback().list();
    }
    return out;
  }

  async read(id: string): Promise<ProjectPayload | null> {
    const root = await this.opfsRoot();
    if (!root) return this.requireFallback().read(id);
    const dir = await this.projectDir(id, false);
    if (!dir) return null;
    const metaFile = await this.readOpfsFile(dir, META_FILE);
    if (!metaFile) return null;
    try {
      const parsed = JSON.parse(await metaFile.text()) as { record?: unknown; doc?: unknown };
      const doc = toDoc(parsed.doc);
      if (!doc) return null;
      void toRecord(parsed.record); // 元数据损坏不阻断读取，list() 时再暴露
      const assets = new Map<string, Uint8Array>();
      try {
        const assetsDir = await dir.getDirectoryHandle(ASSETS_DIR, { create: false });
        for await (const [assetId, handle] of assetsDir.entries()) {
          if (handle.kind !== 'file') continue;
          const file = await this.readOpfsFile(assetsDir, assetId);
          if (!file) continue;
          assets.set(assetId, new Uint8Array(await file.arrayBuffer()));
        }
      } catch {
        // 无 assets 目录 = 空资产
      }
      return { doc, assets };
    } catch {
      return null;
    }
  }

  async write(record: ProjectRecord, payload: ProjectPayload): Promise<void> {
    const root = await this.opfsRoot();
    if (!root) {
      await this.requireFallback().write(record, payload);
      return;
    }
    const dir = await this.projectDir(record.id, true);
    if (!dir) throw new Error(`无法创建项目目录: ${record.id}`);
    const meta: StoredMeta = { record: toStoredMeta(record), doc: payload.doc };
    await this.writeOpfsFile(dir, META_FILE, JSON.stringify(meta));
    if (record.thumbBlob) {
      await this.writeOpfsFile(dir, THUMB_FILE, record.thumbBlob);
    }
    const assetsDir = await dir.getDirectoryHandle(ASSETS_DIR, { create: true });
    for (const [assetId, bytes] of payload.assets) {
      await this.writeOpfsFile(assetsDir, assetId, bytes);
    }
    // 清理已不在文档中的孤儿资产文件
    try {
      const keep = new Set(payload.assets.keys());
      for await (const [name, handle] of assetsDir.entries()) {
        if (handle.kind === 'file' && !keep.has(name)) {
          await assetsDir.removeEntry(name);
        }
      }
    } catch {
      // 清理失败不影响写入结果
    }
  }

  async remove(id: string): Promise<void> {
    const root = await this.opfsRoot();
    if (!root) {
      await this.requireFallback().remove(id);
      return;
    }
    try {
      await root.removeEntry(id, { recursive: true });
    } catch {
      // 不存在视为已删除
    }
  }
}

// ---------- IndexedDB ----------

interface IdbValue {
  id: string;
  name: string;
  kind: ProjectKind;
  description: string;
  updatedAt: number;
  createdAt: number;
  tags: string[];
  trashed: boolean;
  thumbBlob?: Blob;
  doc: ProjectDoc;
  assets: Array<{ id: string; bytes: Uint8Array }>;
}

class IdbProjectStorage implements ProjectStorage {
  private dbPromise: Promise<IDBDatabase> | null = null;

  private open(): Promise<IDBDatabase> {
    this.dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('当前环境不支持 IndexedDB'));
        return;
      }
      const request = indexedDB.open('failfish', 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('projects')) {
          db.createObjectStore('projects', { keyPath: 'id' });
        }
      };
      request.onsuccess = () => {
        resolve(request.result);
      };
      request.onerror = () => {
        reject(request.error ?? new Error('IndexedDB 打开失败'));
      };
    });
    return this.dbPromise;
  }

  private async run<T>(
    mode: IDBTransactionMode,
    run: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> {
    const db = await this.open();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction('projects', mode);
      const request = run(tx.objectStore('projects'));
      tx.oncomplete = () => {
        resolve(request.result);
      };
      tx.onerror = () => {
        reject(tx.error ?? new Error('IndexedDB 事务失败'));
      };
      tx.onabort = () => {
        reject(tx.error ?? new Error('IndexedDB 事务中止'));
      };
    });
  }

  async list(): Promise<ProjectRecord[]> {
    const rows = await this.run<IdbValue[]>('readonly', (store) => store.getAll() as IDBRequest<IdbValue[]>);
    const out: ProjectRecord[] = [];
    for (const row of rows) {
      const record = toRecord(row);
      if (!record) continue;
      out.push(row.thumbBlob ? { ...record, thumbBlob: row.thumbBlob } : record);
    }
    return out;
  }

  async read(id: string): Promise<ProjectPayload | null> {
    const row = await this.run<IdbValue | undefined>('readonly', (store) => store.get(id) as IDBRequest<IdbValue | undefined>);
    if (!row) return null;
    const doc = toDoc(row.doc);
    if (!doc) return null;
    const assets = new Map<string, Uint8Array>();
    for (const asset of row.assets ?? []) {
      if (asset && typeof asset.id === 'string' && asset.bytes instanceof Uint8Array) {
        assets.set(asset.id, asset.bytes);
      }
    }
    return { doc, assets };
  }

  async write(record: ProjectRecord, payload: ProjectPayload): Promise<void> {
    const value: IdbValue = {
      ...toStoredMeta(record),
      ...(record.thumbBlob ? { thumbBlob: record.thumbBlob } : {}),
      doc: payload.doc,
      assets: [...payload.assets.entries()].map(([id, bytes]) => ({ id, bytes })),
    };
    await this.run('readwrite', (store) => store.put(value));
  }

  async remove(id: string): Promise<void> {
    await this.run('readwrite', (store) => store.delete(id));
  }
}

// ---------- 入口 ----------

/**
 * 能力探测（同步）：有 navigator.storage.getDirectory → OPFS 实现
 *（其内部首次访问失败仍会降级 IndexedDB）；否则直接 IndexedDB 实现。
 */
export function detectStorage(): ProjectStorage {
  if (typeof navigator !== 'undefined' && typeof navigator.storage?.getDirectory === 'function') {
    return new OpfsProjectStorage();
  }
  return new IdbProjectStorage();
}
