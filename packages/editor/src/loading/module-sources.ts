/**
 * 用户来源模块加载（类库 / 扩展 / 插件统一入口）。
 *
 * ⚠ 安全边界说明：扩展与插件来自用户自行提供，本项目不保证安全，
 * 只做结构校验与错误隔离。动态 import 用户代码在浏览器无沙箱——
 * 加载即执行，用户应对自己引入的代码负责。
 *
 * 网络边界：本文件不自动发起任何请求；loadModuleFromUrl 仅在用户显式
 * 提供地址后调用（fetch credentials: 'omit'）。无任何白名单机制，
 * 内网地址（localhost/127./192.168./10. 等）允许加载，但来源如实标注。
 *
 * 模块约定（用户代码需导出）：
 *   export const manifest = { id, name, version, layer: 'library'|'module'|'plugin',
 *                             depends?: string[], description?, permissions? };
 *   export function register({ hub, manifest }) {
 *     // 内部用 hub.registerUserLibrary(...) 或 hub.modules 注册贡献
 *   }
 * 来源（source/origin）由宿主盖章补全，模块自身声明不生效。
 */
import type { ModuleManifest, ModulePermission, ModuleSource, RegistryHub } from '@failfish-studio/core';

const KNOWN_PERMISSIONS: readonly ModulePermission[] = [
  'network',
  'storage',
  'clipboard',
  'audio',
  'gpu',
  'notifications',
];

const REGISTER_EXPORT_RE =
  /export\s+(?:async\s+)?(?:function|const|let|var)\s+register\b|export\s*\{[^}]*\bregister\b/;

export interface LoadedModuleMeta {
  id: string;
  name: string;
  version: string;
  source: ModuleSource;
  origin: string;
}

export interface LoadResult {
  ok: boolean;
  module?: LoadedModuleMeta;
  error?: string;
}

/** 用户模块按约定应导出的形状（结构校验 + 调用契约） */
interface UserModule {
  register?: (ctx: { hub: RegistryHub; manifest: ModuleManifest }) => void | Promise<void>;
  manifest?: unknown;
}

/** 模块内声明的清单（宿主负责补全 optional/load/source/origin 等字段） */
export interface DeclaredManifest {
  id: string;
  name: string;
  version: string;
  layer: 'library' | 'module' | 'plugin';
  depends?: readonly string[];
  description?: string;
  permissions?: readonly ModulePermission[];
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** 校验模块文本是否声明了 register 导出（廉价预检；最终以运行期形状为准） */
export function declaresRegister(text: string): boolean {
  return REGISTER_EXPORT_RE.test(text);
}

/** 解析并校验模块声明的 manifest；返回 null 表示校验失败 */
function parseDeclaredManifest(value: unknown): { ok: true; manifest: DeclaredManifest } | { ok: false; error: string } {
  if (typeof value !== 'object' || value === null) {
    return { ok: false, error: '模块未导出 manifest 清单（需要 `export const manifest = { id, name, version, layer, ... }`）' };
  }
  const m = value as Record<string, unknown>;
  if (typeof m.id !== 'string' || m.id.trim().length === 0) {
    return { ok: false, error: 'manifest.id 必须是非空字符串' };
  }
  if (typeof m.name !== 'string' || m.name.length === 0) {
    return { ok: false, error: 'manifest.name 必须是非空字符串' };
  }
  if (typeof m.version !== 'string' || m.version.length === 0) {
    return { ok: false, error: 'manifest.version 必须是非空字符串' };
  }
  if (m.layer !== 'library' && m.layer !== 'module' && m.layer !== 'plugin') {
    return { ok: false, error: "manifest.layer 必须是 'library' | 'module' | 'plugin'" };
  }
  const depends =
    m.depends === undefined ? [] : Array.isArray(m.depends) && m.depends.every((d) => typeof d === 'string') ? m.depends : null;
  if (depends === null) {
    return { ok: false, error: 'manifest.depends 必须是字符串数组' };
  }
  const permissions =
    m.permissions === undefined
      ? []
      : Array.isArray(m.permissions)
        ? m.permissions.filter((p): p is ModulePermission =>
            typeof p === 'string' && (KNOWN_PERMISSIONS as readonly string[]).includes(p),
          )
        : null;
  if (permissions === null) {
    return { ok: false, error: 'manifest.permissions 必须是权限字符串数组' };
  }
  return {
    ok: true,
    manifest: {
      id: m.id,
      name: m.name,
      version: m.version,
      layer: m.layer,
      depends,
      description: typeof m.description === 'string' ? m.description : undefined,
      permissions,
    },
  };
}

/** 补全为完整 ModuleManifest：来源由宿主盖章（模块声明不生效），一律可卸载、静态加载 */
function completeManifest(
  declared: DeclaredManifest,
  source: 'user-file' | 'user-url',
  origin: string,
): ModuleManifest {
  return {
    id: declared.id,
    name: declared.name,
    version: declared.version,
    layer: declared.layer,
    depends: declared.depends ?? [],
    optional: true,
    permissions: declared.permissions ?? [],
    load: 'static',
    description: declared.description,
    source,
    origin,
  };
}

/** 从模块文本加载：blob URL 动态 import → 结构校验 → 调 register；一切异常就地隔离 */
async function loadFromText(
  hub: RegistryHub,
  text: string,
  source: 'user-file' | 'user-url',
  origin: string,
): Promise<LoadResult> {
  if (!declaresRegister(text)) {
    return {
      ok: false,
      error: '模块未导出 `export function register({ hub, manifest })` 入口，无法加载',
    };
  }
  let blobUrl: string | null = null;
  try {
    const blob = new Blob([text], { type: 'text/javascript' });
    blobUrl = URL.createObjectURL(blob);
    const mod = (await import(blobUrl)) as unknown as UserModule;
    if (typeof mod.register !== 'function') {
      return { ok: false, error: '模块导出的 register 不是函数（结构校验未通过）' };
    }
    const declared = parseDeclaredManifest(mod.manifest);
    if (!declared.ok) return { ok: false, error: declared.error };
    const manifest = completeManifest(declared.manifest, source, origin);
    if (hub.modules.has(manifest.id)) {
      return { ok: false, error: `模块 id “${manifest.id}” 已注册（如需更新请先卸载旧模块）` };
    }
    try {
      await mod.register({ hub, manifest });
    } catch (err) {
      return { ok: false, error: `模块 register 执行失败：${errorMessage(err)}` };
    }
    if (!hub.modules.has(manifest.id)) {
      return {
        ok: false,
        error: '模块 register 执行完成但未注册任何内容（应调用 hub.registerUserLibrary 或 hub.modules.register）',
      };
    }
    return {
      ok: true,
      module: { id: manifest.id, name: manifest.name, version: manifest.version, source, origin },
    };
  } catch (err) {
    return { ok: false, error: `模块加载失败：${errorMessage(err)}` };
  } finally {
    if (blobUrl !== null) URL.revokeObjectURL(blobUrl);
  }
}

/** 从用户提供的本地文件加载模块 */
export async function loadModuleFromFile(hub: RegistryHub, file: File): Promise<LoadResult> {
  if (typeof file !== 'object' || file === null || typeof file.text !== 'function') {
    return { ok: false, error: '未提供有效的文件对象' };
  }
  let text: string;
  try {
    text = await file.text();
  } catch (err) {
    return { ok: false, error: `读取文件失败：${errorMessage(err)}` };
  }
  return loadFromText(hub, text, 'user-file', file.name);
}

/**
 * 从用户显式提供的 URL 加载模块（fetch credentials: 'omit'）。
 * 仅接受 http(s) 地址；内网地址格式（localhost/127./192.168./10./172.16-31.）
 * 允许加载，但来源会如实标注为该地址。不做任何安全承诺。
 */
export async function loadModuleFromUrl(hub: RegistryHub, url: string): Promise<LoadResult> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, error: `地址格式无效：${url}` };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: '仅支持 http(s) 地址' };
  }
  let text: string;
  try {
    const res = await fetch(url, { credentials: 'omit' });
    if (!res.ok) {
      return { ok: false, error: `获取模块失败：HTTP ${res.status}` };
    }
    text = await res.text();
  } catch (err) {
    return { ok: false, error: `获取模块失败：${errorMessage(err)}` };
  }
  return loadFromText(hub, text, 'user-url', url);
}

// ---------- 加载前元信息 ----------

/** 描述模块（加载前元信息与来源标识）所需的最小清单形状 */
export interface ModuleManifestLike {
  name?: string;
  version?: string;
  source?: ModuleSource;
  origin?: string;
  description?: string;
}

export interface ModuleMetaInfo {
  name: string;
  version: string;
  source: string;
  origin: string | null;
  description: string;
}

/** 内网地址格式判定（localhost/127./10./192.168./172.16-31.） */
export function isIntranetAddress(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.startsWith('127.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      host === '[::1]' ||
      host === '::1'
    );
  } catch {
    return false;
  }
}

/** 展示模块元信息与来源标识（内网来源会在描述中注明） */
export function describeModule(manifest: ModuleManifestLike): ModuleMetaInfo {
  const origin = typeof manifest.origin === 'string' ? manifest.origin : '';
  const description = typeof manifest.description === 'string' ? manifest.description : '';
  const intranetNote =
    manifest.source === 'user-url' && origin.length > 0 && isIntranetAddress(origin) ? '（来源为内网地址）' : '';
  return {
    name: typeof manifest.name === 'string' ? manifest.name : '(未命名模块)',
    version: typeof manifest.version === 'string' ? manifest.version : '0.0.0',
    source: manifest.source ?? 'builtin',
    origin: origin.length > 0 ? origin : null,
    description: `${description}${intranetNote}`,
  };
}
