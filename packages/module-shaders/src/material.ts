/**
 * 材质服务：doc.materials 的 CRUD + uniforms 绑定 + 变体 + 应用路径。
 *
 * 【v1 材质真正生效路径 —— 如实文档】
 * core 的 ObjectNode 没有材质字段、module-3d 的 mesh props 只有颜色 —— v1 材质
 * 的实际作用面是两条：
 *   1. 后处理链（全屏）：applyMaterialToPost 把材质的 shader + uniforms 作为一条
 *      后处理 pass 启用（经 postprocess 的 post: 桥）；
 *   2. mesh 颜色统一覆盖：applyMaterialToMeshColor 把材质的 u_color（颜色类 uniform）
 *      写回 mesh 节点的 color 属性（文档变更，走宿主 apply 入撤销历史）。
 * 2D 对象逐对象滤镜（ghost/颜色映射）与 WebGPU 管线 v1 未实现（见未竟项）。
 *
 * 【mat:object effects 桥（v1 约定）】
 * `mat:object` 键承载「对象 → 材质」绑定（值为 doc.materials 键序中材质的 1 起
 * 序号；0/未设置 = 无绑定），供未来渲染器消费 —— module-3d 的 Renderer3D v1
 * 不读取它（module-3d 不改），本模块只提供写入与解析辅助并如实标注。
 *
 * 【变体存储】MaterialAsset 模型（core）无变体字段 —— v1 把变体集合以 JSON 字符串
 * 存在 material.uniforms['__variants__'] 保留键下（Value 允许 string；渲染侧读取
 * uniforms 时经 effectiveUniforms 过滤保留键）。
 */
import type { MaterialAsset, ShaderAsset, TargetApi, Value } from '@failfish-studio/core';
import { addMaterial, removeMaterial, updateCustomProps, updateMaterial, type ProjectDoc } from '@failfish-studio/core';
import { postEnableKey, postParamKey, postStrengthKey, setPostEffect } from './postprocess';

/** 变体在 uniforms 中的保留键（JSON 序列化） */
export const VARIANTS_KEY = '__variants__';

/** 对象→材质绑定的 effects 桥键（v1 约定，见文件头） */
export const MAT_OBJECT_EFFECT_KEY = 'mat:object';

/** 变体 = 命名的 uniform 覆盖集 */
export interface MaterialVariant {
  name: string;
  uniforms: Record<string, Value>;
}

let idSeq = 0;
const newMaterialId = (): string => `ff_mat_${Date.now().toString(16)}${(idSeq++).toString(16)}`;

// ---------- CRUD ----------

/** 由着色器创建材质：uniforms 取参数默认值，纹理槽取 texture 参数名，混合 normal。 */
export function createMaterialFromShader(doc: ProjectDoc, shader: ShaderAsset, name?: string): MaterialAsset {
  const uniforms: Record<string, Value> = {};
  const textures: Record<string, string> = {};
  for (const param of shader.params) {
    if (param.type === 'texture') textures[param.name] = '';
    else uniforms[param.name] = param.default;
  }
  const material: MaterialAsset = {
    id: newMaterialId(),
    name: name !== undefined && name.trim() !== '' ? name.trim() : uniqueName(doc, `${shader.name} 材质`),
    shaderId: shader.id,
    uniforms,
    textures,
    blend: 'normal',
  };
  addMaterial(doc, material);
  return material;
}

/** 局部更新（经 core updateMaterial）。 */
export function patchMaterial(doc: ProjectDoc, id: string, patch: Partial<Omit<MaterialAsset, 'id'>>): void {
  updateMaterial(doc, id, patch);
}

/** 设置一个 uniform 值（数值 / 颜色字符串）。 */
export function setMaterialUniform(doc: ProjectDoc, id: string, name: string, value: Value): void {
  const material = doc.materials[id];
  if (material === undefined) return;
  patchMaterial(doc, id, { uniforms: { ...material.uniforms, [name]: value } });
}

/** 设置纹理槽（值为 image 资产 id；'' = 空）。 */
export function setMaterialTexture(doc: ProjectDoc, id: string, slot: string, assetId: string): void {
  const material = doc.materials[id];
  if (material === undefined) return;
  patchMaterial(doc, id, { textures: { ...material.textures, [slot]: assetId } });
}

/** 删除材质。 */
export function deleteMaterial(doc: ProjectDoc, id: string): void {
  removeMaterial(doc, id);
}

/** 材质列表（按名字稳定排序）。 */
export function listMaterials(doc: ProjectDoc): MaterialAsset[] {
  return Object.values(doc.materials).sort((a, b) => a.name.localeCompare(b.name));
}

// ---------- 变体 ----------

/** 读取材质的全部变体（无变体返回空数组；损坏 JSON 静默忽略）。 */
export function variantsOf(material: MaterialAsset): MaterialVariant[] {
  const raw = material.uniforms[VARIANTS_KEY];
  if (typeof raw !== 'string') return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (v): v is MaterialVariant =>
        typeof v === 'object' && v !== null && typeof (v as MaterialVariant).name === 'string' &&
        typeof (v as MaterialVariant).uniforms === 'object' && (v as MaterialVariant).uniforms !== null,
    );
  } catch {
    return [];
  }
}

/** 添加/覆盖一个变体（uniform 覆盖集；写回保留键）。 */
export function saveVariant(material: MaterialAsset, variant: MaterialVariant): void {
  const variants = variantsOf(material).filter((v) => v.name !== variant.name);
  variants.push({ name: variant.name, uniforms: { ...variant.uniforms } });
  material.uniforms = { ...material.uniforms, [VARIANTS_KEY]: JSON.stringify(variants) };
}

/** 删除一个变体。 */
export function removeVariant(material: MaterialAsset, name: string): void {
  const variants = variantsOf(material).filter((v) => v.name !== name);
  material.uniforms = { ...material.uniforms, [VARIANTS_KEY]: JSON.stringify(variants) };
}

/** 把变体应用到材质本体（覆盖进 uniforms；保留键不动）。 */
export function applyVariant(doc: ProjectDoc, id: string, variantName: string): void {
  const material = doc.materials[id];
  if (material === undefined) return;
  const variant = variantsOf(material).find((v) => v.name === variantName);
  if (variant === undefined) return;
  patchMaterial(doc, id, { uniforms: { ...material.uniforms, ...variant.uniforms } });
}

/** 有效 uniforms = 材质 uniforms + 变体覆盖，剥离保留键。 */
export function effectiveUniforms(material: MaterialAsset, variantName?: string): Record<string, Value> {
  const out: Record<string, Value> = {};
  for (const [key, value] of Object.entries(material.uniforms)) {
    if (key === VARIANTS_KEY) continue;
    out[key] = value;
  }
  if (variantName !== undefined) {
    const variant = variantsOf(material).find((v) => v.name === variantName);
    if (variant !== undefined) Object.assign(out, variant.uniforms);
  }
  return out;
}

// ---------- 应用路径（v1：后处理链 + mesh 颜色统一覆盖） ----------

/** 材质在 doc.materials 键序中的 1 起序号（无 → null）。 */
export function materialIndexOf(doc: ProjectDoc, materialId: string): number | null {
  const keys = Object.keys(doc.materials).sort();
  const index = keys.indexOf(materialId);
  return index >= 0 ? index + 1 : null;
}

/** 按 mat:object 桥值反查材质 id（未来渲染器语义；v1 面板未消费）。 */
export function materialByIndex(doc: ProjectDoc, index: number): string | null {
  if (index <= 0) return null;
  const keys = Object.keys(doc.materials).sort();
  return keys[index - 1] ?? null;
}

/**
 * 写 mat:object 绑定（v1 约定桥；module-3d 的渲染器暂不读取 —— 预留给
 * 未来的对象级材质管线）。运行时积木 / 调试工具可调用。
 */
export function bindMaterialToTarget(target: TargetApi, materialIndex: number): void {
  target.effects[MAT_OBJECT_EFFECT_KEY] = materialIndex;
}

/**
 * 路径 1：把材质作为后处理 pass 启用 —— shader + 有效 uniforms 写入 post: 桥
 * （颜色 hex 打包为数值；数值直传；纹理槽 v1 在后处理路径不生效）。
 */
export function applyMaterialToPost(doc: ProjectDoc, materialId: string): boolean {
  const material = doc.materials[materialId];
  if (material === undefined || material.shaderId === null) return false;
  const shader = doc.shaders[material.shaderId];
  if (shader === undefined) return false;
  const shaderKey = shader.id;
  setPostEffect(postEnableKey(shaderKey), 1);
  setPostEffect(postStrengthKey(shaderKey), effectiveNumber(material, 'u_strength', 1));
  for (const [name, value] of Object.entries(effectiveUniforms(material))) {
    if (typeof value === 'number' && Number.isFinite(value)) {
      setPostEffect(postParamKey(shaderKey, name), value);
    } else if (typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value)) {
      setPostEffect(postParamKey(shaderKey, name), Number.parseInt(value.slice(1), 16));
    }
  }
  return true;
}

function effectiveNumber(material: MaterialAsset, name: string, fallback: number): number {
  const value = material.uniforms[name];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/**
 * 路径 2：mesh 颜色统一覆盖 —— 材质中颜色类 uniform（u_color / color 参数，hex
 * 字符串）写回 mesh 节点的 color 属性（文档变更；宿主经 apply 包裹入历史）。
 */
export function applyMaterialToMeshColor(doc: ProjectDoc, materialId: string, meshNodeId: string): boolean {
  const material = doc.materials[materialId];
  if (material === undefined) return false;
  const shader = material.shaderId !== null ? doc.shaders[material.shaderId] : undefined;
  if (shader === undefined) return false;
  const colorParam = shader.params.find((p) => p.type === 'color' && (p.name === 'u_color' || p.name === 'color'));
  if (colorParam === undefined) return false;
  const uniforms = effectiveUniforms(material);
  const color = uniforms[colorParam.name];
  if (typeof color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(color)) return false;
  updateCustomProps(doc, meshNodeId, { color });
  return true;
}

/** 最小宿主形状（core mutations 直接作用于 ProjectDoc 草稿；纯逻辑测试友好）。 */

function uniqueName(doc: ProjectDoc, base: string): string {
  const names = new Set(Object.values(doc.materials).map((m) => m.name));
  if (!names.has(base)) return base;
  for (let i = 2; i < 1000; i++) {
    const candidate = `${base} ${i}`;
    if (!names.has(candidate)) return candidate;
  }
  return `${base} ${Date.now().toString(16)}`;
}
