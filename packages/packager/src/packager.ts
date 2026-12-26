/**
 * 三条导出路径（HTML / 桌面 / 移动端）。
 *
 * 共用结构「运行时 + 资源包」：
 * - HTML：单文件——播放器运行时（IIFE）+ 资源包 JSON 内嵌，浏览器直接打开。
 * - 桌面 / 移动：宿主文件（来自导出模板，当前内置为占位描述型模板）+
 *   project.ffpack（资源包）+ runtime.js（播放器运行时）+ icon.png，打成 zip。
 *   绝不打包 Electron / Chromium / Node——导出产物 = 宿主 + 资源包 + 运行时。
 *
 * 运行时着色器语义：着色器在运行时按后端编译（WebGPU→WGSL / WebGL→GLSL），
 * 不在导出时预编译锁死（module-shaders 可在运行时挂接重载钩子）。
 */
import { buildPack, serializePack, type BuildPackOptions, type ProjectDoc } from '@failfish-studio/core';
import type { ExportTemplate } from './template';
import { TARGET_PLATFORMS } from './template';
import { buildZip, decodeUtf8, encodeUtf8, readZip } from './zip';

const TARGET_LABEL: Readonly<Record<ExportTemplate['target'], string>> = {
  html: '网页（HTML）',
  desktop: '桌面端',
  mobile: '移动端',
};

/** 编辑器分离存储的资产字节（doc 内可能不带 bytes） */
export type AssetBytes = Map<string, Uint8Array>;

/** 把分离存储的资产字节合并进文档副本（不改动原 doc；buildPack 从副本取 bytes） */
function docWithAssets(doc: ProjectDoc, assets: AssetBytes): ProjectDoc {
  const merged = structuredClone(doc) as ProjectDoc;
  for (const [id, bytes] of assets) {
    const entry = merged.assets[id];
    if (entry) entry.data = bytes;
  }
  return merged;
}

/** 工程名 → 安全文件名片段（保留中文字符） */
function filenameSlug(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned.length > 0 ? cleaned : 'project';
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** JS 代码内嵌 <script> 时防提前闭合：`</script` 在 JS 字符串/正则里可安全写成 `<\/script` */
function escapeInlineScript(js: string): string {
  return js.replace(/<\/script/gi, '<\\/script');
}

/** JSON 内嵌 <script type="application/json">：所有 `<` 转为 \u003c（JSON 合法转义，阻断 `</script>`） */
function escapeInlineJson(json: string): string {
  return json.replace(/</g, '\\u003c');
}

// ---------- HTML 导出 ----------

export interface ExportHtmlOptions {
  /** 页面标题（默认取工程名） */
  title?: string;
}

export interface ExportHtmlInput {
  readonly doc: ProjectDoc;
  /** 分离存储的资产字节（id → bytes）；缺省时使用 doc 内嵌 data */
  readonly assets: AssetBytes;
  /** 播放器运行时（apps/player 的 IIFE 构建产物 ff-player.js 内容） */
  readonly playerBundleJs: string;
  readonly options?: ExportHtmlOptions;
}

export interface ExportHtmlResult {
  filename: string;
  html: string;
  /** 产物体积（UTF-8 字节数） */
  totalBytes: number;
}

/** 单文件 HTML 导出：运行时 + 资源包内嵌同一文件。 */
export function exportHtml({ doc, assets, playerBundleJs, options }: ExportHtmlInput): ExportHtmlResult {
  const packJson = serializePack(buildPack(docWithAssets(doc, assets)));
  const title = escapeHtml(options?.title ?? doc.name);
  const html = [
    '<!doctype html>',
    '<html lang="zh-CN">',
    '<head>',
    '<meta charset="UTF-8" />',
    '<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />',
    `<title>${title}</title>`,
    '<!--',
    '  failfish-studio 导出产物：播放器运行时 + 资源包内嵌。',
    '  着色器在运行时按后端编译（WebGPU→WGSL / WebGL→GLSL），不在导出时预编译锁死；',
    '  module-shaders 可在运行时挂接 window.FailfishPlayer.reloadShader 动态重载。',
    '-->',
    '</head>',
    '<body>',
    `<script>${escapeInlineScript(playerBundleJs)}</script>`,
    `<script type="application/json" id="ff-pack">${escapeInlineJson(packJson)}</script>`,
    '<script>window.__FF_PACK_EL__ = document.getElementById(\'ff-pack\')?.textContent ?? \'\';</script>',
    '</body>',
    '</html>',
    '',
  ].join('\n');
  return {
    filename: `${filenameSlug(doc.name)}.html`,
    html,
    totalBytes: encodeUtf8(html).length,
  };
}

// ---------- 桌面 / 移动导出（共用装配） ----------

export interface ExportTargetInput {
  readonly doc: ProjectDoc;
  readonly assets: AssetBytes;
  readonly template: ExportTemplate;
  /** 应用图标（PNG 字节；写入产物 icon.png） */
  readonly iconAsset?: Uint8Array;
  /** 播放器运行时（apps/player 的 IIFE 构建产物内容；写入产物 runtime.js） */
  readonly playerBundleJs: string;
}

export interface ExportTargetResult {
  filename: string;
  /** zip 产物字节（提示：字段名 blob 但内容是 Uint8Array，不含类型包装） */
  blob: Uint8Array;
}

function assertTemplateTarget(template: ExportTemplate, target: 'desktop' | 'mobile'): void {
  if (template.target !== target) {
    throw new Error(
      `导出目标不符：模板「${template.name}」（${template.id}）面向${TARGET_LABEL[template.target]}，不能用于${TARGET_LABEL[target]}导出`,
    );
  }
  if (template.platform !== undefined && !TARGET_PLATFORMS[target].includes(template.platform)) {
    throw new Error(
      `导出平台不符：模板「${template.name}」声明的 platform "${template.platform}" 不属于${TARGET_LABEL[target]}（允许：${TARGET_PLATFORMS[target].join(' / ')}）`,
    );
  }
}

function placeholderReadme(doc: ProjectDoc, template: ExportTemplate, target: 'desktop' | 'mobile'): string {
  const lines = [
    'failfish-studio 导出产物（管线验证占位）',
    '======================================',
    '',
    `工程：${doc.name}（${doc.id}）`,
    `模板：${template.name}（${template.id} v${template.version}）`,
    `目标：${TARGET_LABEL[target]}`,
    `生成时间：${new Date().toISOString()}`,
    '',
    '产物结构（三条导出路径共用「运行时 + 资源包」）：',
    '  project.ffpack   工程资源包（场景树、积木脚本、资产二进制）',
    '  runtime.js       播放器运行时（独立播放器，体积优先）',
  ];
  if (!template.files.some((f) => f.role === 'host')) {
    lines.push('  （本产物暂无宿主文件——精简原生宿主二进制由模板 SDK 提供，当前为占位）');
  }
  lines.push(
    '',
    '宿主二进制说明：精简原生宿主由「模板 SDK」提供；当前内置的 desktop-generic /',
    'mobile-generic 为描述型占位模板，本产物用于验证「宿主 + 资源包 + 运行时」装配管线。',
    '禁止 Electron / Chromium / Node 式打包。',
    '',
    '验证方式：将本 zip 拖入 apps/export-host（或把 project.ffpack 与 runtime.js 放入',
    '任何静态宿主）即可运行；着色器在运行时按后端编译（WebGPU→WGSL / WebGL→GLSL），',
    '未在导出时预编译。',
    '',
  );
  return lines.join('\n');
}

async function assembleTargetExport(
  input: ExportTargetInput,
  target: 'desktop' | 'mobile',
): Promise<ExportTargetResult> {
  const { doc, assets, template, iconAsset, playerBundleJs } = input;
  assertTemplateTarget(template, target);

  const reserved = new Set(['project.ffpack', 'runtime.js', 'icon.png']);
  const entries: Array<{ path: string; data: Uint8Array }> = [];

  // 1) 模板文件（宿主 / 资源 / 清单；内置占位模板 files 为空）
  let hasHost = false;
  for (const file of template.files) {
    if (file.role === 'host') hasHost = true;
    if (file.data === undefined) continue;
    if (reserved.has(file.path)) {
      throw new Error(`模板文件与导出产物保留路径冲突：${file.path}（保留：project.ffpack / runtime.js / icon.png）`);
    }
    entries.push({ path: file.path, data: file.data });
  }

  // 2) 资源包 + 运行时（共用）
  entries.push({ path: 'project.ffpack', data: encodeUtf8(serializePack(buildPack(docWithAssets(doc, assets)))) });
  entries.push({ path: 'runtime.js', data: encodeUtf8(playerBundleJs) });

  // 3) 图标
  if (iconAsset !== undefined) entries.push({ path: 'icon.png', data: iconAsset });

  // 4) 占位模板：README 说明（宿主二进制待模板 SDK 提供，本产物验证管线）
  if (!hasHost) entries.push({ path: 'README-占位说明.txt', data: encodeUtf8(placeholderReadme(doc, template, target)) });

  const blob = buildZip(entries);
  const platformSuffix = template.platform !== undefined ? `-${template.platform}` : '';
  return {
    filename: `${filenameSlug(doc.name)}-${target}${platformSuffix}.zip`,
    blob,
  };
}

/** 桌面端导出：模板宿主文件 + 资源包 + 运行时 + 图标 → zip。绝不打包 Electron/Chromium/Node。 */
export async function exportDesktop(input: ExportTargetInput): Promise<ExportTargetResult> {
  return assembleTargetExport(input, 'desktop');
}

/** 移动端导出：同桌面（平台族校验 android / ios）。 */
export async function exportMobile(input: ExportTargetInput): Promise<ExportTargetResult> {
  return assembleTargetExport(input, 'mobile');
}

// ---------- .ffpack 导出 ----------

export interface AssemblePackOptions extends BuildPackOptions {}

export interface AssemblePackResult {
  filename: string;
  content: string;
}

/** 资源包导出：工程 + 资产 → .ffpack（JSON 文本，可直接交换/导入）。 */
export function assemblePack(doc: ProjectDoc, assets: AssetBytes, opts?: AssemblePackOptions): AssemblePackResult {
  const pack = buildPack(docWithAssets(doc, assets), { includeAssets: opts?.includeAssets });
  return {
    filename: `${filenameSlug(doc.name)}.ffpack`,
    content: serializePack(pack),
  };
}

// ---------- 工具导出（宿主/测试用） ----------

/** 从导出 zip 中提取资源包文本（找不到 project.ffpack 返回 null） */
export function extractPackFromExportZip(zip: Uint8Array): string | null {
  const entry = readZip(zip).find((e) => e.path === 'project.ffpack');
  return entry === undefined ? null : decodeUtf8(entry.data);
}
