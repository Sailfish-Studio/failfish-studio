/**
 * doc.shaders 的 CRUD 辅助（基于 core mutations.addShader/updateShader/removeShader）
 * + 新建着色器默认模板。所有「写」操作都作用于宿主传入的 doc 草稿
 * （面板经 useProjectStore.apply 包裹后入撤销历史）。
 */
import type { ProjectDoc, ShaderAsset, ShaderParam } from '@failfish-studio/core';
import { addShader, removeShader, updateShader } from '@failfish-studio/core';

let idSeq = 0;
const newShaderId = (): string => `ff_shdr_${Date.now().toString(16)}${(idSeq++).toString(16)}`;

/** 新建着色器的默认模板（unlit 颜色；可编辑） */
export const DEFAULT_SHADER_TEMPLATE: Readonly<ShaderAsset> = {
  id: '',
  name: '新着色器',
  language: 'glsl',
  vertex: [
    '#version 300 es',
    'precision highp float;',
    'in vec3 a_position;',
    'in vec3 a_normal;',
    'uniform mat4 u_mvp;',
    'uniform mat4 u_model;',
    'out vec3 v_normal;',
    'void main() {',
    '  v_normal = mat3(u_model) * a_normal;',
    '  gl_Position = u_mvp * vec4(a_position, 1.0);',
    '}',
  ].join('\n'),
  fragment: [
    '#version 300 es',
    'precision highp float;',
    'in vec3 v_normal;',
    'uniform vec3 u_color;',
    'out vec4 outColor;',
    'void main() {',
    '  outColor = vec4(u_color, 1.0);',
    '}',
  ].join('\n'),
  params: [{ name: 'u_color', type: 'color', default: '#ffffff' }],
};

/** 由模板创建着色器并加入文档；返回新资产（id 由本函数生成，模板 id 不生效）。 */
export function createShaderFromTemplate(
  doc: ProjectDoc,
  template: Readonly<Omit<ShaderAsset, 'id'>>,
  name?: string,
): ShaderAsset {
  const asset: ShaderAsset = {
    ...structuredClone(template),
    id: newShaderId(),
    name: name !== undefined && name.trim() !== '' ? name.trim() : uniqueShaderName(doc, template.name),
  };
  addShader(doc, asset);
  return asset;
}

/** 新建默认模板着色器。 */
export function createDefaultShader(doc: ProjectDoc, name?: string): ShaderAsset {
  return createShaderFromTemplate(doc, DEFAULT_SHADER_TEMPLATE, name);
}

/** 复制着色器（深拷贝 + 新 id/名）。 */
export function duplicateShader(doc: ProjectDoc, id: string): ShaderAsset | null {
  const source = doc.shaders[id];
  if (source === undefined) return null;
  return createShaderFromTemplate(doc, source, `${source.name} 副本`);
}

/** 更新源码 / 语言 / 名字 / params（经 core updateShader）。 */
export function patchShader(doc: ProjectDoc, id: string, patch: Partial<Omit<ShaderAsset, 'id'>>): void {
  updateShader(doc, id, patch);
}

/** 删除着色器（core 会自动解绑引用它的材质）。 */
export function deleteShader(doc: ProjectDoc, id: string): void {
  removeShader(doc, id);
}

/** 着色器列表（按名字稳定排序）。 */
export function listShaders(doc: ProjectDoc): ShaderAsset[] {
  return Object.values(doc.shaders).sort((a, b) => a.name.localeCompare(b.name));
}

/** 名字去重：重名时追加 2、3… */
function uniqueShaderName(doc: ProjectDoc, base: string): string {
  const names = new Set(Object.values(doc.shaders).map((s) => s.name));
  if (!names.has(base)) return base;
  for (let i = 2; i < 1000; i++) {
    const candidate = `${base} ${i}`;
    if (!names.has(candidate)) return candidate;
  }
  return `${base} ${Date.now().toString(16)}`;
}

/** params 编辑辅助：按名更新一个参数（不存在则追加）。 */
export function upsertShaderParam(shader: ShaderAsset, name: string, param: ShaderParam): void {
  const index = shader.params.findIndex((p) => p.name === name);
  if (index >= 0) shader.params[index] = param;
  else shader.params.push(param);
}

/** params 编辑辅助：删除参数。 */
export function removeShaderParam(shader: ShaderAsset, name: string): void {
  const index = shader.params.findIndex((p) => p.name === name);
  if (index >= 0) shader.params.splice(index, 1);
}

/**
 * 最小宿主形状：只需要 doc.shaders 表（core mutations 直接作用于 ProjectDoc 草稿；
 * 用结构化接口便于纯逻辑测试）。
 */
