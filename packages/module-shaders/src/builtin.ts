/**
 * 内置着色器库（模板；不自动进工程文档 —— 面板「从内置库导入」生成新 shader）。
 *
 * - 对象类（unlit / lambert / pbr / particle / skinning-placeholder）：顶点着色器统一
 *   a_position/a_normal + u_mvp/u_model；片元含完整可编译 GLSL（#version 300 es）。
 * - 后处理类（blur / tonemap / fxaa / grading）：全屏四边形顶点（a_position [-1,1]
 *   → v_uv）+ 采样 u_texture 的片元。
 * - WGSL 版本：unlit / lambert / blur 三个（`wgsl` 字段，language 'both'，
 *   单文件 @vertex/@fragment 双入口；WebGPU 不可用时面板仅保存不预览）。
 * - 蒙皮占位：真实蒙皮（a_weights/a_joints + 骨骼矩阵）由骨骼动画模块（module-animation）
 *   联动后启用，这里只保留可编译的静态占位。
 */
import type { ShaderAsset } from '@failfish-studio/core';
import type { ProjectDoc } from '@failfish-studio/core';
import { createShaderFromTemplate } from './shader-asset';

/** 内置条目 = ShaderAsset + 库 key + 可选 WGSL 源（导入工程时剥离附加字段） */
export interface BuiltinShaderAsset extends ShaderAsset {
  readonly key: string;
  readonly wgsl?: string;
}

// ---------- 共用顶点（对象类） ----------

const OBJECT_VERTEX = [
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
].join('\n');

// ---------- 共用顶点（后处理全屏四边形） ----------

const POST_VERTEX = [
  '#version 300 es',
  'precision highp float;',
  'in vec2 a_position; // 裁剪空间 [-1, 1] 四边形',
  'out vec2 v_uv;',
  'void main() {',
  '  v_uv = a_position * 0.5 + 0.5;',
  '  gl_Position = vec4(a_position, 0.0, 1.0);',
  '}',
].join('\n');

// ---------- WGSL ----------

const WGSL_UNLIT = /* wgsl */`struct Uniforms {
  mvp: mat4x4<f32>,
  model: mat4x4<f32>,
  color: vec4<f32>,
};
@group(0) @binding(0) var<uniform> u: Uniforms;

struct VertexOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) normal: vec3<f32>,
};

@vertex
fn vs(@location(0) position: vec3<f32>, @location(1) normal: vec3<f32>) -> VertexOut {
  var out: VertexOut;
  out.pos = u.mvp * vec4<f32>(position, 1.0);
  out.normal = (u.model * vec4<f32>(normal, 0.0)).xyz;
  return out;
}

@fragment
fn fs(in: VertexOut) -> @location(0) vec4<f32> {
  return vec4<f32>(u.color.rgb, 1.0);
}
`;

const WGSL_LAMBERT = /* wgsl */`struct Uniforms {
  mvp: mat4x4<f32>,
  model: mat4x4<f32>,
  color: vec4<f32>,
  light_dir: vec4<f32>,
  light_color: vec4<f32>,
  ambient: vec4<f32>,
};
@group(0) @binding(0) var<uniform> u: Uniforms;

struct VertexOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) normal: vec3<f32>,
};

@vertex
fn vs(@location(0) position: vec3<f32>, @location(1) normal: vec3<f32>) -> VertexOut {
  var out: VertexOut;
  out.pos = u.mvp * vec4<f32>(position, 1.0);
  out.normal = (u.model * vec4<f32>(normal, 0.0)).xyz;
  return out;
}

@fragment
fn fs(in: VertexOut) -> @location(0) vec4<f32> {
  let n = normalize(in.normal);
  let diff = max(dot(n, normalize(u.light_dir.xyz)), 0.0);
  let rgb = u.color.rgb * (u.light_color.rgb * diff + u.ambient.rgb);
  return vec4<f32>(rgb, 1.0);
}
`;

const WGSL_BLUR = /* wgsl */`struct Params {
  texel_size: vec4<f32>, // xy = 像素 uv 步长（方向由 pass 决定）
  radius: f32,
  _pad: vec2<f32>,
};
@group(0) @binding(0) var<uniform> u: Params;
@group(0) @binding(1) var tex: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;

struct VertexOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn vs(@location(0) position: vec2<f32>) -> VertexOut {
  var out: VertexOut;
  out.pos = vec4<f32>(position, 0.0, 1.0);
  out.uv = position * 0.5 + vec2<f32>(0.5, 0.5);
  return out;
}

// 两 pass 高斯：水平 / 垂直各一次（u.texel_size.xy 指向本 pass 方向）
@fragment
fn fs(in: VertexOut) -> @location(0) vec4<f32> {
  let step = u.texel_size.xy * (1.0 + u.radius);
  let c0 = textureSample(tex, samp, in.uv);
  let c1 = textureSample(tex, samp, in.uv + step * 1.38461538);
  let c2 = textureSample(tex, samp, in.uv - step * 1.38461538);
  let c3 = textureSample(tex, samp, in.uv + step * 3.23076923);
  let c4 = textureSample(tex, samp, in.uv - step * 3.23076923);
  return c0 * 0.22702703 + (c1 + c2) * 0.31621622 + (c3 + c4) * 0.07027027;
}
`;

// ---------- 内置库 ----------

export const BUILTIN_SHADERS: readonly BuiltinShaderAsset[] = [
  {
    key: 'unlit',
    id: '',
    name: '无光照（纯色）',
    language: 'both',
    vertex: OBJECT_VERTEX,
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
    wgsl: WGSL_UNLIT,
    params: [{ name: 'u_color', type: 'color', default: '#ffffff' }],
  },
  {
    key: 'lambert',
    id: '',
    name: '基础光照（Lambert）',
    language: 'both',
    vertex: OBJECT_VERTEX,
    fragment: [
      '#version 300 es',
      'precision highp float;',
      'in vec3 v_normal;',
      'uniform vec3 u_color;',
      'uniform vec3 u_light_dir;',
      'uniform vec3 u_light_color;',
      'uniform float u_ambient;',
      'out vec4 outColor;',
      'void main() {',
      '  vec3 n = normalize(v_normal);',
      '  float diff = max(dot(n, normalize(u_light_dir)), 0.0);',
      '  vec3 rgb = u_color * (u_light_color * diff + vec3(u_ambient));',
      '  outColor = vec4(rgb, 1.0);',
      '}',
    ].join('\n'),
    wgsl: WGSL_LAMBERT,
    params: [
      { name: 'u_color', type: 'color', default: '#ffffff' },
      { name: 'u_light_dir', type: 'vec3', default: '0.5 0.8 0.6' },
      { name: 'u_light_color', type: 'color', default: '#ffffff' },
      { name: 'u_ambient', type: 'float', default: 0.25 },
    ],
  },
  {
    key: 'pbr',
    id: '',
    name: '基础 PBR（简化 metallic/roughness）',
    language: 'glsl',
    vertex: OBJECT_VERTEX,
    fragment: [
      '#version 300 es',
      'precision highp float;',
      'in vec3 v_normal;',
      'uniform vec3 u_color;',
      'uniform vec3 u_light_dir;',
      'uniform float u_metallic;',
      'uniform float u_roughness;',
      'out vec4 outColor;',
      'void main() {',
      '  vec3 n = normalize(v_normal);',
      '  vec3 l = normalize(u_light_dir);',
      '  vec3 v = vec3(0.0, 0.0, 1.0); // 视线近似',
      '  vec3 h = normalize(l + v);',
      '  float ndl = max(dot(n, l), 0.0);',
      '  float ndh = max(dot(n, h), 0.0);',
      '  float a = max(u_roughness * u_roughness, 0.002);',
      '  float spec = pow(ndh, 2.0 / (a * a) - 2.0) * 0.25 / (3.14159265 * a * a);',
      '  vec3 diffuse = u_color * ndl * (1.0 - u_metallic);',
      '  vec3 specular = mix(vec3(0.04), u_color, u_metallic) * spec * ndl;',
      '  outColor = vec4(diffuse + specular, 1.0);',
      '}',
    ].join('\n'),
    params: [
      { name: 'u_color', type: 'color', default: '#c0c0c0' },
      { name: 'u_light_dir', type: 'vec3', default: '0.5 0.8 0.6' },
      { name: 'u_metallic', type: 'float', default: 0.5 },
      { name: 'u_roughness', type: 'float', default: 0.4 },
    ],
  },
  {
    key: 'particle',
    id: '',
    name: '粒子（UV 动画示例）',
    language: 'glsl',
    vertex: OBJECT_VERTEX,
    fragment: [
      '#version 300 es',
      'precision highp float;',
      'in vec3 v_normal;',
      'uniform float u_time;',
      'uniform vec3 u_color;',
      'out vec4 outColor;',
      'void main() {',
      '  // 由法线推导伪 UV，做随时间流动的波纹（uv 动画示例）',
      '  vec2 uv = vec2(atan(v_normal.z, v_normal.x), acos(clamp(v_normal.y, -1.0, 1.0)));',
      '  float wave = sin(uv.x * 8.0 + u_time * 3.0) * 0.5 + 0.5;',
      '  float fade = sin(uv.y * 6.0 - u_time * 2.0) * 0.5 + 0.5;',
      '  outColor = vec4(u_color * (0.35 + 0.65 * wave * fade), 1.0);',
      '}',
    ].join('\n'),
    params: [
      { name: 'u_time', type: 'float', default: 0 },
      { name: 'u_color', type: 'color', default: '#3f79e8' },
    ],
  },
  {
    key: 'skinning-placeholder',
    id: '',
    name: '蒙皮占位（骨骼动画联动）',
    language: 'glsl',
    vertex: [
      '#version 300 es',
      'precision highp float;',
      '// 蒙皮占位：真实蒙皮（a_weights/a_joints + u_bone_mats[64]）由骨骼动画模块',
      '// （module-animation）联动后启用；当前为可编译的静态版本。',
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
      '  float tint = 0.5 + 0.5 * v_normal.y;',
      '  outColor = vec4(u_color * tint, 1.0);',
      '}',
    ].join('\n'),
    params: [{ name: 'u_color', type: 'color', default: '#e8a13f' }],
  },
  {
    key: 'post-blur',
    id: '',
    name: '后处理 · 模糊（两 pass 高斯）',
    language: 'both',
    vertex: POST_VERTEX,
    fragment: [
      '#version 300 es',
      'precision highp float;',
      'in vec2 v_uv;',
      'uniform sampler2D u_texture;',
      'uniform vec2 u_texel_size; // 像素 uv 步长（两 pass 分别为水平/垂直）',
      'uniform float u_radius;',
      'out vec4 outColor;',
      'void main() {',
      '  vec2 step = u_texel_size * (1.0 + max(u_radius, 0.0));',
      '  vec4 c0 = texture(u_texture, v_uv);',
      '  vec4 c1 = texture(u_texture, v_uv + step * 1.38461538);',
      '  vec4 c2 = texture(u_texture, v_uv - step * 1.38461538);',
      '  vec4 c3 = texture(u_texture, v_uv + step * 3.23076923);',
      '  vec4 c4 = texture(u_texture, v_uv - step * 3.23076923);',
      '  outColor = c0 * 0.22702703 + (c1 + c2) * 0.31621622 + (c3 + c4) * 0.07027027;',
      '}',
    ].join('\n'),
    wgsl: WGSL_BLUR,
    params: [
      { name: 'u_radius', type: 'float', default: 1 },
      { name: 'u_intensity', type: 'float', default: 1 },
    ],
  },
  {
    key: 'post-tonemap',
    id: '',
    name: '后处理 · 色调映射（ACES 近似）',
    language: 'glsl',
    vertex: POST_VERTEX,
    fragment: [
      '#version 300 es',
      'precision highp float;',
      'in vec2 v_uv;',
      'uniform sampler2D u_texture;',
      'uniform float u_exposure;',
      'out vec4 outColor;',
      'vec3 aces_approx(vec3 x) {',
      '  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);',
      '}',
      'void main() {',
      '  vec3 hdr = texture(u_texture, v_uv).rgb * u_exposure;',
      '  outColor = vec4(aces_approx(hdr), 1.0);',
      '}',
    ].join('\n'),
    params: [
      { name: 'u_exposure', type: 'float', default: 1 },
      { name: 'u_intensity', type: 'float', default: 1 },
    ],
  },
  {
    key: 'post-fxaa',
    id: '',
    name: '后处理 · 抗锯齿（FXAA 简化）',
    language: 'glsl',
    vertex: POST_VERTEX,
    fragment: [
      '#version 300 es',
      'precision highp float;',
      'in vec2 v_uv;',
      'uniform sampler2D u_texture;',
      'uniform vec2 u_texel_size;',
      'out vec4 outColor;',
      'float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }',
      'void main() {',
      '  vec2 t = u_texel_size;',
      '  vec3 c  = texture(u_texture, v_uv).rgb;',
      '  float l0 = luma(c);',
      '  float lN = luma(texture(u_texture, v_uv + vec2(0.0, t.y)).rgb);',
      '  float lS = luma(texture(u_texture, v_uv - vec2(0.0, t.y)).rgb);',
      '  float lE = luma(texture(u_texture, v_uv + vec2(t.x, 0.0)).rgb);',
      '  float lW = luma(texture(u_texture, v_uv - vec2(t.x, 0.0)).rgb);',
      '  float minL = min(min(lN, lS), min(lE, lW));',
      '  float maxL = max(max(lN, lS), max(lE, lW));',
      '  // 边缘（亮度差超阈值）时沿最小梯度方向混合 —— FXAA 简化版',
      '  float range = maxL - minL;',
      '  if (range < 0.15) { outColor = vec4(c, 1.0); return; }',
      '  vec3 blur = (c + texture(u_texture, v_uv + vec2(t.x, t.y)).rgb',
      '                 + texture(u_texture, v_uv - vec2(t.x, t.y)).rgb',
      '                 + texture(u_texture, v_uv + vec2(t.x, -t.y)).rgb',
      '                 + texture(u_texture, v_uv - vec2(t.x, -t.y)).rgb) / 5.0;',
      '  outColor = vec4(mix(c, blur, clamp(range * 2.0, 0.0, 1.0)), 1.0);',
      '}',
    ].join('\n'),
    params: [{ name: 'u_intensity', type: 'float', default: 1 }],
  },
  {
    key: 'post-grading',
    id: '',
    name: '后处理 · 色彩分级（lift/gamma/gain）',
    language: 'glsl',
    vertex: POST_VERTEX,
    fragment: [
      '#version 300 es',
      'precision highp float;',
      'in vec2 v_uv;',
      'uniform sampler2D u_texture;',
      'uniform vec3 u_lift;',
      'uniform vec3 u_gamma;',
      'uniform vec3 u_gain;',
      'out vec4 outColor;',
      'void main() {',
      '  vec3 c = texture(u_texture, v_uv).rgb;',
      '  c = c * u_gain + u_lift;',
      '  c = pow(max(c, vec3(0.0)), 1.0 / max(u_gamma, vec3(0.0001)));',
      '  outColor = vec4(c, 1.0);',
      '}',
    ].join('\n'),
    params: [
      { name: 'u_lift', type: 'color', default: '#000000' },
      { name: 'u_gamma', type: 'color', default: '#808080' },
      { name: 'u_gain', type: 'color', default: '#ffffff' },
    ],
  },
];

/** 按 key 取内置条目。 */
export function builtinByKey(key: string): BuiltinShaderAsset | undefined {
  return BUILTIN_SHADERS.find((s) => s.key === key);
}

/** 剥离内置附加字段 → 可入 doc.shaders 的纯 ShaderAsset。 */
export function toDocShader(builtin: Readonly<BuiltinShaderAsset>): Omit<ShaderAsset, 'id'> {
  const { key: _key, wgsl: _wgsl, ...asset } = builtin;
  void _key;
  void _wgsl;
  return { ...asset };
}

/** 从内置库导入到工程（新 id + 名字去重）；返回创建的资产，未知 key 返回 null。 */
export function importBuiltinShader(doc: ProjectDoc, key: string): ShaderAsset | null {
  const builtin = builtinByKey(key);
  if (builtin === undefined) return null;
  // 不显式传 name：createShaderFromTemplate 用模板名做唯一化（重名自动加序号）
  return createShaderFromTemplate(doc, { ...toDocShader(builtin), name: builtin.name });
}
