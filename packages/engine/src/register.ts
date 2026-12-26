/**
 * engine 模块注册：模块清单 + markLoaded + 三种内置摄像机类型贡献。
 * 编辑器/宿主通过 registerEngine(hub) 把引擎挂到统一注册表。
 */
import type { CameraTypeContribution, ModuleManifest, RegistryHub } from '@failfish-studio/core';

const ENGINE_MANIFEST: ModuleManifest = {
  id: 'engine',
  name: '渲染引擎',
  version: '0.1.0',
  layer: 'engine',
  depends: ['core-blocks'],
  optional: false,
  permissions: ['audio'],
  load: 'static',
  source: 'builtin',
  description: '场景运行时：渲染管线、摄像机、输入、音频与 WASM 桥',
};

const CAMERA_TYPES: readonly CameraTypeContribution[] = [
  {
    kind: 'cameraType',
    id: 'camera-2d',
    module: 'engine',
    title: '2D 正交摄像机',
    order: 10,
    cameraType: 'camera-2d',
    label: '2D 正交',
    dimension: '2d',
    projection: 'orthographic',
    defaults: { zoom: 1, projection: 'orthographic' },
  },
  {
    kind: 'cameraType',
    id: 'camera-3d-perspective',
    module: 'engine',
    title: '3D 透视摄像机',
    order: 20,
    cameraType: 'camera-3d-perspective',
    label: '3D 透视',
    dimension: '3d',
    projection: 'perspective',
    defaults: { fov: 60, near: 0.1, far: 1000, projection: 'perspective' },
  },
  {
    kind: 'cameraType',
    id: 'camera-3d-ortho',
    module: 'engine',
    title: '3D 正交摄像机',
    order: 30,
    cameraType: 'camera-3d-ortho',
    label: '3D 正交',
    dimension: '3d',
    projection: 'orthographic',
    defaults: { orthographicSize: 10, projection: 'orthographic' },
  },
];

/**
 * 注册 engine 模块（幂等：重复调用视为热重载，贡献同 key 覆盖更新）。
 * 失败会抛出（engine 为非可选静态模块，由宿主在启动早期调用）。
 */
export function registerEngine(hub: RegistryHub): void {
  if (!hub.modules.has('engine')) {
    hub.modules.register(ENGINE_MANIFEST);
  }
  for (const contribution of CAMERA_TYPES) {
    hub.modules.addContribution(contribution);
  }
  hub.modules.markLoaded('engine');
}
