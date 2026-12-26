/**
 * 导出模板系统。
 *
 * 模板 = 描述导出产物结构的清单（template.json）+ 可选的宿主/资源文件。
 * 三条导出路径（HTML / 桌面 / 移动端）共用「运行时 + 资源包」，差异只在宿主：
 * - html：无宿主二进制（单文件 HTML）。
 * - desktop / mobile：描述型模板——精简原生宿主二进制由模板 SDK 提供，
 *   当前内置的 desktop-generic / mobile-generic 为管线测试占位（files 为空）。
 *   禁止 Electron 式打包，导出产物 = 宿主 + 资源包 + 运行时。
 *
 * 安全与网络边界：无任何内置白名单、不自动联网拉取模板列表；
 * importTemplate* 只在用户动作时被调用（本地文件 / 用户自填远程地址）。
 */
import { buildZip, decodeUtf8, encodeUtf8, readZip, sha256Hex, type ZipEntry } from './zip';

export type ExportTarget = 'html' | 'desktop' | 'mobile';
export type ExportPlatform = 'windows' | 'macos' | 'linux' | 'android' | 'ios';
export type TemplateFileRole = 'host' | 'resource' | 'manifest';
export type TemplateSource = 'builtin' | 'user-file' | 'user-url';

export interface ExportTemplateFile {
  /** 产物内的相对路径（/ 分隔） */
  readonly path: string;
  readonly role: TemplateFileRole;
  /** 文件内容 sha256（hex）。导入模板逐文件校验后保留，供展示/复核 */
  readonly sha256?: string;
  /** 文件字节（导入模板携带；内置描述型模板无） */
  readonly data?: Uint8Array;
}

export interface ExportTemplate {
  /** 模板唯一 id，如 'html'、'desktop-generic' */
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly target: ExportTarget;
  /** 目标平台（html 无；desktop = windows/macos/linux，mobile = android/ios） */
  readonly platform?: ExportPlatform;
  readonly description: string;
  /** 模板提供的文件清单（host = 宿主占位/二进制，resource = 资源文件，manifest = 清单文件） */
  readonly files: readonly ExportTemplateFile[];
  /** 模板指纹（导入时对 template.json 计算） */
  readonly sha256?: string;
  /** 所需最低运行时版本 */
  readonly minRuntimeVersion: string;
  /** 来源标注：内置 / 用户本地文件 / 用户自填远程地址 */
  readonly source?: TemplateSource;
  /** 来源标识（文件名或 URL） */
  readonly origin?: string;
}

/** 占位模板说明（桌面/移动通用）：宿主二进制待模板 SDK 提供 */
export const PLACEHOLDER_TEMPLATE_DESCRIPTION =
  '精简原生宿主二进制由模板 SDK 提供，当前为管线测试占位——禁止 Electron 式打包，导出产物 = 宿主 + 资源包 + 运行时';

export const BUILTIN_TEMPLATES: readonly ExportTemplate[] = [
  {
    id: 'html',
    name: '网页（单文件 HTML）',
    version: '1.0.0',
    target: 'html',
    description: '单文件 HTML 导出：播放器运行时与资源包内嵌同一文件，浏览器直接打开即运行。',
    files: [{ path: 'index.html', role: 'host' }],
    minRuntimeVersion: '0.1.0',
    source: 'builtin',
  },
  {
    id: 'desktop-generic',
    name: '桌面端（通用占位）',
    version: '0.1.0',
    target: 'desktop',
    description: PLACEHOLDER_TEMPLATE_DESCRIPTION,
    files: [],
    minRuntimeVersion: '0.1.0',
    source: 'builtin',
  },
  {
    id: 'mobile-generic',
    name: '移动端（通用占位）',
    version: '0.1.0',
    target: 'mobile',
    description: PLACEHOLDER_TEMPLATE_DESCRIPTION,
    files: [],
    minRuntimeVersion: '0.1.0',
    source: 'builtin',
  },
];

export function findBuiltinTemplate(id: string): ExportTemplate | undefined {
  return BUILTIN_TEMPLATES.find((t) => t.id === id);
}

/** 各导出目标允许的平台族 */
export const TARGET_PLATFORMS: Readonly<Record<ExportTarget, readonly ExportPlatform[]>> = {
  html: [],
  desktop: ['windows', 'macos', 'linux'],
  mobile: ['android', 'ios'],
};

const FILE_ROLES: readonly TemplateFileRole[] = ['host', 'resource', 'manifest'];
const TEMPLATE_MANIFEST_PATH = 'template.json';

// ---------- template.json 校验 ----------

interface TemplateJsonFile {
  readonly path: string;
  readonly role: TemplateFileRole;
  readonly sha256: string;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function readString(source: Record<string, unknown>, key: string): string | null {
  const v = source[key];
  return typeof v === 'string' && v.trim().length > 0 ? v : null;
}

function parseTemplateManifest(raw: unknown): { ok: true; manifest: Record<string, unknown>; files: TemplateJsonFile[] } | { ok: false; error: string } {
  if (!isRecord(raw)) {
    return { ok: false, error: `模板结构缺失：${TEMPLATE_MANIFEST_PATH} 必须是 JSON 对象` };
  }
  const id = readString(raw, 'id');
  if (id === null) return { ok: false, error: '模板结构缺失：template.json 缺少有效的 id（非空字符串）' };
  const name = readString(raw, 'name');
  if (name === null) return { ok: false, error: '模板结构缺失：template.json 缺少有效的 name（非空字符串）' };
  const version = readString(raw, 'version');
  if (version === null) return { ok: false, error: '模板结构缺失：template.json 缺少有效的 version（非空字符串）' };
  const target = readString(raw, 'target');
  if (target === null || target !== 'html' && target !== 'desktop' && target !== 'mobile') {
    return {
      ok: false,
      error: `模板结构缺失：target 必须是 "html" | "desktop" | "mobile"（当前为 ${JSON.stringify(raw.target) ?? 'null'}）`,
    };
  }
  const description = typeof raw.description === 'string' ? raw.description : '';
  const minRuntimeVersion =
    raw.minRuntimeVersion === undefined ? '0.1.0' : readString(raw, 'minRuntimeVersion') ?? '';
  if (minRuntimeVersion === '') {
    return { ok: false, error: '模板结构缺失：minRuntimeVersion 必须是非空字符串' };
  }
  // 平台：可选，但必须属于目标平台族
  let platform: ExportPlatform | undefined;
  if (raw.platform !== undefined) {
    const p = readString(raw, 'platform');
    const allowed = TARGET_PLATFORMS[target];
    if (p === null || !allowed.includes(p as ExportPlatform)) {
      const family = allowed.length > 0 ? allowed.join(' / ') : '（html 模板不声明 platform）';
      return { ok: false, error: `模板平台不符：target "${target}" 不接受 platform ${JSON.stringify(raw.platform)}（允许：${family}）` };
    }
    platform = p as ExportPlatform;
  }
  // 文件清单
  if (!Array.isArray(raw.files)) {
    return { ok: false, error: '模板结构缺失：files 必须是数组（{path, role, sha256}）' };
  }
  const files: TemplateJsonFile[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < raw.files.length; i++) {
    const f = raw.files[i];
    if (!isRecord(f)) {
      return { ok: false, error: `模板结构缺失：files[${i}] 必须是对象` };
    }
    const path = readString(f, 'path');
    if (path === null) return { ok: false, error: `模板结构缺失：files[${i}].path 必须是非空字符串` };
    const role = readString(f, 'role');
    if (role === null || !FILE_ROLES.includes(role as TemplateFileRole)) {
      return { ok: false, error: `模板结构缺失：files[${i}].role 必须是 ${FILE_ROLES.join(' / ')}（当前为 ${JSON.stringify(f.role) ?? 'null'}）` };
    }
    const sha = readString(f, 'sha256');
    if (sha === null || !/^[0-9a-fA-F]{64}$/.test(sha)) {
      return { ok: false, error: `模板结构缺失：files[${i}]（${path}）缺少有效的 sha256 校验和（64 位十六进制）` };
    }
    if (seen.has(path)) return { ok: false, error: `模板结构缺失：files 中路径重复 ${path}` };
    seen.add(path);
    files.push({ path, role: role as TemplateFileRole, sha256: sha.toLowerCase() });
  }
  return {
    ok: true,
    manifest: { id, name, version, target, platform, description, minRuntimeVersion },
    files,
  };
}

/** 解析模板 zip 字节：读 zip → 校验 template.json → 逐文件比对 sha256 */
async function parseTemplateZip(bytes: Uint8Array, source: TemplateSource, origin: string): Promise<ExportTemplate> {
  let entries: ZipEntry[];
  try {
    entries = readZip(bytes);
  } catch (err) {
    throw new Error(`模板压缩包解析失败：${err instanceof Error ? err.message : String(err)}`);
  }
  const manifestEntry = entries.find((e) => e.path === TEMPLATE_MANIFEST_PATH);
  if (manifestEntry === undefined) {
    throw new Error(`模板结构缺失：压缩包内未找到 ${TEMPLATE_MANIFEST_PATH} 清单文件`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(decodeUtf8(manifestEntry.data));
  } catch (err) {
    throw new Error(`模板结构缺失：${TEMPLATE_MANIFEST_PATH} 不是有效的 JSON（${err instanceof Error ? err.message : String(err)}）`);
  }
  const parsed = parseTemplateManifest(raw);
  if (!parsed.ok) throw new Error(parsed.error);
  const { manifest, files } = parsed;

  // 逐文件存在性 + 校验和比对
  const byPath = new Map(entries.map((e) => [e.path, e]));
  const verifiedFiles: ExportTemplateFile[] = [];
  for (const f of files) {
    const entry = byPath.get(f.path);
    if (entry === undefined) {
      throw new Error(`模板文件缺失：压缩包内没有清单声明的文件「${f.path}」`);
    }
    const actual = await sha256Hex(entry.data);
    if (actual !== f.sha256) {
      throw new Error(`模板校验和不符：「${f.path}」清单声明 ${f.sha256}，实际内容为 ${actual}`);
    }
    verifiedFiles.push({ path: f.path, role: f.role, sha256: f.sha256, data: entry.data });
  }

  const fingerprint = await sha256Hex(manifestEntry.data);
  return {
    id: manifest.id as string,
    name: manifest.name as string,
    version: manifest.version as string,
    target: manifest.target as ExportTarget,
    platform: manifest.platform as ExportPlatform | undefined,
    description: manifest.description as string,
    files: verifiedFiles,
    sha256: fingerprint,
    minRuntimeVersion: manifest.minRuntimeVersion as string,
    source,
    origin,
  };
}

/**
 * 从用户本地文件导入模板（zip：template.json + 声明的文件）。
 * 仅在用户动作时调用；不发起任何网络请求。
 * 校验失败抛可读中文错误（结构缺失 / 校验和不符 / 平台不符）。
 */
export async function importTemplateFromFile(file: File): Promise<ExportTemplate> {
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch (err) {
    throw new Error(`读取模板文件失败：${err instanceof Error ? err.message : String(err)}`);
  }
  return parseTemplateZip(bytes, 'user-file', file.name);
}

/**
 * 从用户自填的远程地址导入模板（fetch credentials: 'omit'）。
 * 仅在用户动作时调用；无白名单、不自动联网拉取模板列表。
 */
export async function importTemplateFromUrl(url: string): Promise<ExportTemplate> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`模板地址格式无效：${url}`);
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('模板地址仅支持 http(s)');
  }
  let bytes: Uint8Array;
  try {
    const res = await fetch(url, { credentials: 'omit' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    bytes = new Uint8Array(await res.arrayBuffer());
  } catch (err) {
    throw new Error(`获取模板失败：${err instanceof Error ? err.message : String(err)}`);
  }
  return parseTemplateZip(bytes, 'user-url', url);
}

// ---------- 模板打包（供模板 SDK / 测试构造模板 zip） ----------

/** 把模板（template.json + 文件字节）打包为 zip。文件 sha256 自动计算写入清单。 */
export async function buildTemplateZip(meta: {
  id: string;
  name: string;
  version: string;
  target: ExportTarget;
  platform?: ExportPlatform;
  description?: string;
  minRuntimeVersion?: string;
  files: ReadonlyArray<{ path: string; role: TemplateFileRole; data: Uint8Array }>;
}): Promise<Uint8Array> {
  const manifestFiles = await Promise.all(
    meta.files.map(async (f) => ({ path: f.path, role: f.role, sha256: await sha256Hex(f.data) })),
  );
  const manifest = {
    id: meta.id,
    name: meta.name,
    version: meta.version,
    target: meta.target,
    ...(meta.platform !== undefined ? { platform: meta.platform } : {}),
    description: meta.description ?? '',
    minRuntimeVersion: meta.minRuntimeVersion ?? '0.1.0',
    files: manifestFiles,
  };
  const entries = [
    { path: TEMPLATE_MANIFEST_PATH, data: encodeUtf8(`${JSON.stringify(manifest, null, 2)}\n`) },
    ...meta.files.map((f) => ({ path: f.path, data: f.data })),
  ];
  return buildZip(entries);
}
