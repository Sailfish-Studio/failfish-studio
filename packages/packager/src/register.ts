/**
 * packager 模块注册（统一注册表挂载）。
 * 模块清单 + 三个导出器贡献（exporter.html / exporter.desktop / exporter.mobile）。
 *
 * 清单说明：ModuleLayer 枚举中存在 'packager' 层（core/src/registry/manifest.ts），
 * 故 layer 取 'packager'（而非降级到 'module'）；宿主（编辑器）按需动态 import
 * 本包后调用 registerPackager 静态注册（load: 'lazy' 仅为来源标记，无需入口解析器）。
 */
import type { ExporterContribution, ModuleManifest, RegistryHub } from '@failfish-studio/core';

const PACKAGER_MANIFEST: ModuleManifest = {
  id: 'packager',
  name: '导出与打包',
  version: '0.1.0',
  layer: 'packager',
  depends: [],
  optional: true,
  permissions: [],
  load: 'lazy',
  source: 'builtin',
  description: 'HTML / 桌面 / 移动端三条导出路径（运行时 + 资源包）、导出模板系统与导出运行时引导',
};

const EXPORTER_CONTRIBUTIONS: readonly ExporterContribution[] = [
  {
    kind: 'exporter',
    id: 'exporter.html',
    module: 'packager',
    title: '导出网页（HTML）',
    order: 10,
    exporter: 'exporter.html',
    label: '网页（单文件 HTML）',
    target: 'html',
    description: '单文件 HTML：播放器运行时与资源包内嵌，浏览器直接打开即运行',
  },
  {
    kind: 'exporter',
    id: 'exporter.desktop',
    module: 'packager',
    title: '导出桌面应用',
    order: 20,
    exporter: 'exporter.desktop',
    label: '桌面应用（ZIP）',
    target: 'desktop',
    description: '宿主 + 资源包 + 运行时；精简原生宿主二进制由模板 SDK 提供（禁止 Electron 式打包）',
  },
  {
    kind: 'exporter',
    id: 'exporter.mobile',
    module: 'packager',
    title: '导出移动应用',
    order: 30,
    exporter: 'exporter.mobile',
    label: '移动应用（ZIP）',
    target: 'mobile',
    description: '宿主 + 资源包 + 运行时；精简原生宿主二进制由模板 SDK 提供（禁止 Electron 式打包）',
  },
];

/**
 * 注册 packager 模块与导出器贡献（幂等：重复调用视为热重载，贡献同 key 覆盖更新）。
 * 由宿主在用户触发导出（或启动）时调用。
 */
export function registerPackager(hub: RegistryHub): void {
  if (!hub.modules.has('packager')) {
    hub.modules.register(PACKAGER_MANIFEST);
  }
  for (const contribution of EXPORTER_CONTRIBUTIONS) {
    hub.modules.addContribution(contribution);
  }
  hub.modules.markLoaded('packager');
}
