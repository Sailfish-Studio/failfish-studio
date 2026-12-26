/**
 * 节点类型贡献数据：mesh（网格）与 light（灯光）。
 * defaults 与 props（PropSchema）一一对应；Scene3dPanel 与编辑器检查器共用该 schema 渲染表单。
 */
import type { NodeTypeContribution } from '@failfish-studio/core';

export const MODULE3D_NODE_TYPES: readonly NodeTypeContribution[] = [
  {
    kind: 'nodeType',
    id: 'node-type-mesh',
    module: 'module-3d',
    title: '网格',
    order: 10,
    nodeType: 'mesh',
    label: '网格',
    icon: 'cube',
    category: '3D',
    defaults: { geometry: 'box', asset: '', scale: 1, color: '#3f79e8' },
    props: [
      { name: 'geometry', label: '几何体', type: 'enum', options: ['box', 'plane', 'sphere'] },
      { name: 'asset', label: '模型资源（GLTF/GLB）', type: 'asset' },
      { name: 'scale', label: '缩放', type: 'number', min: 0.01, step: 0.1 },
      { name: 'color', label: '颜色', type: 'color' },
    ],
  },
  {
    kind: 'nodeType',
    id: 'node-type-light',
    module: 'module-3d',
    title: '灯光',
    order: 20,
    nodeType: 'light',
    label: '灯光',
    icon: 'broadcast',
    category: '3D',
    defaults: { lightType: 'directional', color: '#ffffff', intensity: 1 },
    props: [
      { name: 'lightType', label: '灯光类型', type: 'enum', options: ['directional', 'ambient'] },
      { name: 'color', label: '颜色', type: 'color' },
      { name: 'intensity', label: '强度', type: 'number', min: 0, max: 2, step: 0.05 },
    ],
  },
];

/** mesh 节点 props 默认值（新建节点用；与贡献 defaults 同源）。 */
export function meshNodeDefaults(): Record<string, string | number | boolean> {
  const mesh = MODULE3D_NODE_TYPES[0];
  return { ...mesh.defaults };
}

/** light 节点 props 默认值。 */
export function lightNodeDefaults(): Record<string, string | number | boolean> {
  const light = MODULE3D_NODE_TYPES[1];
  return { ...light.defaults };
}
