/**
 * 资源包格式（failfish-pack v1）：单文件交换/归档格式。
 * 包内 project 为不含二进制（bytes）的 ProjectDoc；资产二进制以 base64 存于 assets 数组。
 * parsePack 做结构校验（format/version/必填/资产引用闭环），错误以可读中文返回，不抛出。
 */
import type {
  AssetKind,
  ExtensionRef,
  LibraryRef,
  PluginRef,
  ProjectDoc,
  ProjectKind,
  ProjectSettings,
} from '../project/model';

export interface PackAssetEntry {
  id: string;
  name: string;
  kind: AssetKind;
  mime: string;
  encoding: 'base64';
  data: string;
}

export interface ResourcePackManifest {
  id: string;
  name: string;
  description: string;
  kind: ProjectKind;
  createdAt: string;
  settings: ProjectSettings;
  libraries: LibraryRef[];
  extensions: ExtensionRef[];
  plugins: PluginRef[];
}

export interface ResourcePack {
  format: 'failfish-pack';
  version: 1;
  manifest: ResourcePackManifest;
  /** 工程文档（不含资产 bytes） */
  project: ProjectDoc;
  assets: PackAssetEntry[];
}

export interface BuildPackOptions {
  /** 'all' 或要包含的资产 id 列表（未包含的资产条目一并从 project.assets 移除，保证引用闭环） */
  includeAssets?: 'all' | string[];
}

export interface ParsePackResult {
  pack?: ResourcePack;
  /** 结构校验问题（可读中文）；非空时 pack 为 undefined */
  issues: string[];
}

export interface PackToDocResult {
  doc?: ProjectDoc;
  issues: string[];
}

// ---------- base64（浏览器 / Bun 通用） ----------

const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_LOOKUP: Record<string, number> = {};
for (let i = 0; i < B64_ALPHABET.length; i++) {
  B64_LOOKUP[B64_ALPHABET[i]] = i;
}

/** Uint8Array → base64。btoa 分块处理大数组（块长为 3 的倍数，避免中途产生 '=' 填充）。 */
export function bytesToBase64(bytes: Uint8Array): string {
  if (bytes.length === 0) return '';
  const CHUNK = 30720; // 3 × 10240
  let out = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const end = Math.min(i + CHUNK, bytes.length);
    let bin = '';
    for (let j = i; j < end; j++) bin += String.fromCharCode(bytes[j]);
    out += btoa(bin);
  }
  return out;
}

/** base64 → Uint8Array（自实现解码，容忍空白与无效字符） */
export function base64ToBytes(text: string): Uint8Array {
  const s = text.replace(/[^A-Za-z0-9+/=]/g, '');
  const pad = s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0;
  const len = s.length - pad;
  const out = new Uint8Array(Math.floor((len * 3) / 4));
  let o = 0;
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < len; i++) {
    const v = B64_LOOKUP[s[i]];
    if (v === undefined) continue;
    buffer = (buffer << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o] = (buffer >> bits) & 0xff;
      o++;
    }
  }
  return o === out.length ? out : out.subarray(0, o);
}

// ---------- 构建 / 序列化 ----------

export function buildPack(doc: ProjectDoc, opts?: BuildPackOptions): ResourcePack {
  const include = opts?.includeAssets ?? 'all';
  const project = structuredClone(doc) as ProjectDoc;
  const assets: PackAssetEntry[] = [];
  for (const [id, entry] of Object.entries(project.assets)) {
    const included = include === 'all' || (Array.isArray(include) && include.includes(id));
    if (!included) {
      delete project.assets[id];
      continue;
    }
    const bytes = doc.assets[id]?.data;
    assets.push({
      id,
      name: entry.name,
      kind: entry.kind,
      mime: entry.mime,
      encoding: 'base64',
      data: bytes ? bytesToBase64(bytes) : '',
    });
    // 包内文档不含 bytes
    entry.data = undefined;
  }
  const manifest: ResourcePackManifest = {
    id: project.id,
    name: project.name,
    description: project.description,
    kind: project.kind,
    createdAt: new Date().toISOString(),
    settings: project.settings,
    libraries: project.libraries,
    extensions: project.extensions,
    plugins: project.plugins,
  };
  return { format: 'failfish-pack', version: 1, manifest, project, assets };
}

export function serializePack(pack: ResourcePack): string {
  return `${JSON.stringify(pack, null, 2)}\n`;
}

// ---------- 解析 / 校验 ----------

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function requireString(
  source: Record<string, unknown>,
  key: string,
  path: string,
  issues: string[],
  opts?: { allowEmpty?: boolean },
): string | null {
  const v = source[key];
  const allowEmpty = opts?.allowEmpty ?? false;
  if (typeof v !== 'string' || (!allowEmpty && v.trim() === '')) {
    issues.push(`${path} 缺少必填字符串字段 ${key}`);
    return null;
  }
  return v;
}

const ASSET_KINDS: readonly string[] = ['image', 'audio', 'model', 'font', 'json'];

/** 结构校验：format/version/必填字段/资产引用闭环（返回问题列表，空即通过） */
function validatePackStructure(pack: unknown): string[] {
  const issues: string[] = [];
  if (!isRecord(pack)) {
    issues.push('资源包必须是 JSON 对象');
    return issues;
  }
  if (pack.format !== 'failfish-pack') {
    issues.push(`format 必须为 "failfish-pack"（当前为 ${JSON.stringify(pack.format) ?? 'null'}）`);
  }
  if (pack.version !== 1) {
    issues.push(`不支持的资源包版本 ${String(pack.version)}（当前仅支持 1）`);
  }
  // manifest
  const manifest = pack.manifest;
  if (!isRecord(manifest)) {
    issues.push('manifest 必须是对象');
  } else {
    requireString(manifest, 'id', 'manifest', issues);
    requireString(manifest, 'name', 'manifest', issues);
    requireString(manifest, 'description', 'manifest', issues, { allowEmpty: true });
    if (typeof manifest.kind !== 'string' || !['2d', '3d', 'blank'].includes(manifest.kind)) {
      issues.push(`manifest.kind 必须是 "2d" | "3d" | "blank"（当前为 ${String(manifest.kind)}）`);
    }
    if (typeof manifest.createdAt !== 'string' || manifest.createdAt.trim() === '') {
      issues.push('manifest.createdAt 必须是非空字符串');
    }
    if (!isRecord(manifest.settings)) issues.push('manifest.settings 必须是对象');
    for (const key of ['libraries', 'extensions', 'plugins'] as const) {
      if (!Array.isArray(manifest[key])) issues.push(`manifest.${key} 必须是数组`);
    }
  }
  // project
  const project = pack.project;
  if (!isRecord(project)) {
    issues.push('project 必须是对象（ProjectDoc）');
  } else {
    if (project.formatVersion !== 1) {
      issues.push(`project.formatVersion 必须为 1（当前为 ${String(project.formatVersion)}）`);
    }
    for (const key of ['id', 'name'] as const) {
      requireString(project, key, 'project', issues);
    }
    if (!isRecord(project.assets)) issues.push('project.assets 必须是对象');
    if (!isRecord(project.nodes)) issues.push('project.nodes 必须是对象');
  }
  // assets 数组
  const assets = pack.assets;
  const assetIds = new Set<string>();
  if (!Array.isArray(assets)) {
    issues.push('assets 必须是数组');
  } else {
    assets.forEach((entry, i) => {
      const path = `assets[${i}]`;
      if (!isRecord(entry)) {
        issues.push(`${path} 必须是对象`);
        return;
      }
      const id = requireString(entry, 'id', path, issues);
      if (id !== null) {
        if (assetIds.has(id)) issues.push(`${path}.id 重复: ${id}`);
        assetIds.add(id);
      }
      requireString(entry, 'name', path, issues);
      requireString(entry, 'mime', path, issues);
      if (typeof entry.kind !== 'string' || !ASSET_KINDS.includes(entry.kind)) {
        issues.push(`${path}.kind 必须是 ${ASSET_KINDS.join(' / ')}`);
      }
      if (entry.encoding !== 'base64') {
        issues.push(`${path}.encoding 必须为 "base64"`);
      }
      if (typeof entry.data !== 'string') {
        issues.push(`${path}.data 必须是 base64 字符串`);
      } else if (!/^[A-Za-z0-9+/]*={0,2}$/.test(entry.data)) {
        issues.push(`${path}.data 含非法 base64 字符`);
      }
    });
  }
  // 资产引用闭环
  if (isRecord(project) && isRecord(project.assets) && Array.isArray(assets)) {
    for (const id of Object.keys(project.assets)) {
      if (!assetIds.has(id)) issues.push(`project.assets.${id} 在 assets 数组中缺少二进制数据`);
    }
    for (const id of assetIds) {
      if (!(id in project.assets)) issues.push(`assets 中的 ${id} 未被 project.assets 引用`);
    }
  }
  return issues;
}

export function parsePack(text: string): ParsePackResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    return { issues: [`JSON 解析失败: ${err instanceof Error ? err.message : String(err)}`] };
  }
  const issues = validatePackStructure(raw);
  if (issues.length > 0) return { issues };
  return { pack: raw as ResourcePack, issues: [] };
}

/** 还原为工程文档：资产 base64 解码回 Uint8Array（data 字段） */
export function packToDoc(pack: ResourcePack): PackToDocResult {
  const issues = validatePackStructure(pack);
  if (issues.length > 0) return { issues };
  const doc = structuredClone(pack.project) as ProjectDoc;
  for (const entry of pack.assets) {
    const target = doc.assets[entry.id];
    if (target) target.data = base64ToBytes(entry.data);
  }
  return { doc, issues: [] };
}
