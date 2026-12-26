/**
 * Renderer3D：module-3d 的 WebGL2 场景渲染器（实现 engine 的 SceneRenderer）。
 *
 * 每帧流程（render(frame)）：
 * 1. 从 frame.doc + frame.scene 收集场景后代自定义节点（scene.order 深度优先；
 *    zIndex 不参与 3D 排序 —— 3D 场景由深度缓冲决定遮挡，顺序只影响 draw call 次序）。
 * 2. light 节点驱动 uniforms：首个 directional 决定方向（v1 固定 45° 入射），
 *    颜色贡献按 intensity 累加；ambient 累加为环境光。无 light 节点时默认白光。
 * 3. mesh 节点逐个绘制（每 mesh 一次 draw call）：
 *    geometry = 内置（box/plane/sphere）或 'asset:<id>'（GLTF 解析，带缓存）；
 *    变换 = effects 桥（3d:mesh:x/y/z、rotX/Y/Z、scale 百分比）叠加文档 props.scale；
 *    颜色 = props.color（材质系统 v1 的统一覆盖路径也写 props.color）。
 * 4. 视图 = frame.view3d（Camera3D.viewMatrix / projectionMatrix，engine mat4）；
 *    orbit 的 pitch 覆盖（编辑态）叠加到激活摄像机。
 *
 * 画中画（frame.pip）v1 忽略：3D 帧内不画 PiP 小视口（引擎 PiP 目前为 2D 视图语义）。
 * WebGL2 不可用时 render() 静默 no-op —— 2D 编辑器与模块 UI 均不受影响。
 */
import type { CustomNode, ProjectDoc, Value } from '@failfish-studio/core';
import { childrenOf, isCustomNode } from '@failfish-studio/core';
import {
  Camera3D,
  identity,
  multiply,
  rotateX,
  rotateY,
  rotateZ,
  scale as scaleMat4,
  translate,
  type Mat4,
} from '@failfish-studio/engine';
import type { RenderFrame, SceneRenderer } from '@failfish-studio/engine';
import { builtinGeometry, parseGltf, type GeometryData } from './geometry';
import { acquire, createArrayBuffer, createElementBuffer, createProgram, hexToRgb } from './context';
import { LIGHT_EFFECT_KEYS, MESH_EFFECT_KEYS, nodeEffectOf, numberColorToHex } from '../blocks';
import { getOrbitPitch } from '../orbit';

const VERTEX_SOURCE = `#version 300 es
precision highp float;
in vec3 a_position;
in vec3 a_normal;
uniform mat4 u_mvp;
uniform mat4 u_model;
out vec3 v_normal;
void main() {
  v_normal = mat3(u_model) * a_normal;
  gl_Position = u_mvp * vec4(a_position, 1.0);
}
`;

const FRAGMENT_SOURCE = `#version 300 es
precision highp float;
in vec3 v_normal;
uniform vec3 u_color;
uniform vec3 u_lightDir;
uniform vec3 u_lightColor;
uniform vec3 u_ambient;
out vec4 outColor;
void main() {
  vec3 n = normalize(v_normal);
  float diff = max(dot(n, normalize(u_lightDir)), 0.0);
  vec3 rgb = u_color * (u_lightColor * diff + u_ambient);
  outColor = vec4(rgb, 1.0);
}
`;

/** v1 默认方向光方向（light 节点没有方向属性，取固定 45° 入射；normalize 于 shader 内） */
const DEFAULT_LIGHT_DIR: [number, number, number] = [0.5, 0.8, 0.6];

interface GeometryEntry {
  /** 解析失败的占位条目（vao 无效；避免每帧重试解析） */
  failed: boolean;
  dataLength: number;
  vao: WebGLVertexArrayObject | null;
  positionBuf: WebGLBuffer | null;
  normalBuf: WebGLBuffer | null;
  indexBuf: WebGLBuffer | null;
  indexCount: number;
  /** UNSIGNED_SHORT / UNSIGNED_INT 常量值 */
  indexType: number;
}

interface MeshUniforms {
  color: [number, number, number];
}

export class Renderer3D implements SceneRenderer {
  drawCalls = 0;

  private readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  private gl: WebGL2RenderingContext | null;
  private program: WebGLProgram | null = null;
  private uniforms: Record<string, WebGLUniformLocation | null> = {};
  private geometryCache = new Map<string, GeometryEntry>();
  private width = 480;
  private height = 360;
  private dpr = 1;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas) {
    this.canvas = canvas;
    this.gl = acquire(canvas); // 失败返回 null：render 静默 no-op
  }

  /** 逻辑尺寸（CSS 像素）与 devicePixelRatio；尺寸变化时重建后备缓冲。 */
  resize(w: number, h: number, dpr: number): void {
    const nw = Math.max(1, Math.round(w));
    const nh = Math.max(1, Math.round(h));
    const nd = dpr > 0 ? dpr : 1;
    if (this.width === nw && this.height === nh && this.dpr === nd) return;
    this.width = nw;
    this.height = nh;
    this.dpr = nd;
    const bw = Math.round(nw * nd);
    const bh = Math.round(nh * nd);
    if (this.canvas.width !== bw) this.canvas.width = bw;
    if (this.canvas.height !== bh) this.canvas.height = bh;
  }

  render(frame: RenderFrame): void {
    const gl = this.gl;
    if (gl === null || this.disposed) return;
    if (this.program === null && !this.initProgram(gl)) return;
    this.drawCalls = 0;

    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    const bg = frame.scene.background;
    const bgRgb = bg.kind === 'color' && bg.color !== undefined ? hexToRgb(bg.color) : [0.1, 0.11, 0.14];
    gl.clearColor(bgRgb[0], bgRgb[1], bgRgb[2], 1);
    gl.enable(gl.DEPTH_TEST);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const doc = frame.doc;
    if (doc === undefined) return;
    const nodes = collectSceneCustomNodes(doc, frame.scene.id);
    const meshes = nodes.filter((n) => n.type === 'mesh' && n.visible);
    const lights = nodes.filter((n) => n.type === 'light' && n.visible);
    if (meshes.length === 0) {
      this.drawCalls = 0;
      return;
    }

    const view = this.viewMatrixOf(frame, doc);
    const aspect = this.height > 0 ? this.width / this.height : 1;
    const projection = Camera3D.projectionMatrix(this.viewOf(frame), aspect);
    const vp = multiply(projection, view);

    const lighting = collectLighting(lights);
    gl.useProgram(this.program);
    gl.uniform3fv(this.uniforms.u_lightDir ?? null, new Float32Array(lighting.dir));
    gl.uniform3fv(this.uniforms.u_lightColor ?? null, new Float32Array(lighting.color));
    gl.uniform3fv(this.uniforms.u_ambient ?? null, new Float32Array(lighting.ambient));

    for (const mesh of meshes) {
      const entry = this.geometryOf(gl, doc, mesh);
      if (entry === null) continue;
      const model = this.modelMatrixOf(mesh);
      const mvp = multiply(vp, model);
      gl.uniformMatrix4fv(this.uniforms.u_mvp ?? null, false, mvp);
      gl.uniformMatrix4fv(this.uniforms.u_model ?? null, false, model);
      const meshUniforms = this.meshUniformsOf(mesh);
      gl.uniform3f(this.uniforms.u_color ?? null, meshUniforms.color[0], meshUniforms.color[1], meshUniforms.color[2]);
      gl.bindVertexArray(entry.vao);
      gl.drawElements(gl.TRIANGLES, entry.indexCount, entry.indexType, 0);
      this.drawCalls++;
    }
    gl.bindVertexArray(null);
  }

  /** 释放 GL 资源（幂等）：缓存几何体、program，并主动丢弃上下文。 */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const gl = this.gl;
    if (gl !== null) {
      for (const entry of this.geometryCache.values()) {
        gl.deleteBuffer(entry.positionBuf);
        gl.deleteBuffer(entry.normalBuf);
        gl.deleteBuffer(entry.indexBuf);
        gl.deleteVertexArray(entry.vao);
      }
      this.geometryCache.clear();
      if (this.program !== null) gl.deleteProgram(this.program);
      this.program = null;
      try {
        gl.getExtension('WEBGL_lose_context')?.loseContext();
      } catch {
        // 部分宿主不支持该扩展：忽略
      }
    }
    this.gl = null;
  }

  // ---------- 内部 ----------

  private initProgram(gl: WebGL2RenderingContext): boolean {
    const result = createProgram(gl, VERTEX_SOURCE, FRAGMENT_SOURCE);
    if (!result.ok) {
      // 编译失败（理论不可达：内置着色器为固定串）：禁用渲染但不抛出
      console.error('[module-3d] 内置着色器编译失败', result.errors.map((e) => e.message).join('；'));
      this.gl = null;
      return false;
    }
    this.program = result.program;
    this.uniforms = {
      u_mvp: gl.getUniformLocation(result.program, 'u_mvp'),
      u_model: gl.getUniformLocation(result.program, 'u_model'),
      u_color: gl.getUniformLocation(result.program, 'u_color'),
      u_lightDir: gl.getUniformLocation(result.program, 'u_lightDir'),
      u_lightColor: gl.getUniformLocation(result.program, 'u_lightColor'),
      u_ambient: gl.getUniformLocation(result.program, 'u_ambient'),
    };
    return true;
  }

  private viewOf(frame: RenderFrame): ReturnType<typeof Camera3D.fromProps> {
    return frame.view3d ?? { eye: [0, 5, 10], yaw: 0, pitch: -0.46, fov: 60, near: 0.1, far: 1000, ortho: false, orthoSize: 10 };
  }

  /** 视图矩阵；编辑态 orbit pitch 覆盖叠加在激活摄像机上。 */
  private viewMatrixOf(frame: RenderFrame, doc: ProjectDoc): Mat4 {
    const view = this.viewOf(frame);
    const cameraId = doc.activeCameras[frame.scene.id];
    if (cameraId !== undefined) {
      const pitch = getOrbitPitch(cameraId);
      if (pitch !== null && frame.view3d !== undefined) {
        return Camera3D.viewMatrix({ ...frame.view3d, pitch });
      }
    }
    return Camera3D.viewMatrix(view);
  }

  private modelMatrixOf(mesh: CustomNode): Mat4 {
    const propsX = nodeEffectOf(mesh.id, MESH_EFFECT_KEYS.x);
    const propsY = nodeEffectOf(mesh.id, MESH_EFFECT_KEYS.y);
    const propsZ = nodeEffectOf(mesh.id, MESH_EFFECT_KEYS.z);
    const rotX = nodeEffectOf(mesh.id, MESH_EFFECT_KEYS.rotX);
    const rotY = nodeEffectOf(mesh.id, MESH_EFFECT_KEYS.rotY);
    const rotZ = nodeEffectOf(mesh.id, MESH_EFFECT_KEYS.rotZ);
    const scalePct = nodeEffectOf(mesh.id, MESH_EFFECT_KEYS.scale);
    const baseScale = propNumber(mesh.props.scale, 1);
    const effScale = baseScale * ((scalePct ?? 100) / 100);
    const deg2rad = Math.PI / 180;
    let m: Mat4 = identity();
    m = translate(m, propsX ?? 0, propsY ?? 0, propsZ ?? 0);
    if (rotX !== undefined) m = rotateX(m, rotX * deg2rad);
    if (rotY !== undefined) m = rotateY(m, rotY * deg2rad);
    if (rotZ !== undefined) m = rotateZ(m, rotZ * deg2rad);
    m = scaleMat4(m, effScale, effScale, effScale);
    return m;
  }

  private meshUniformsOf(mesh: CustomNode): MeshUniforms {
    const color = propString(mesh.props.color, '#3f79e8');
    return { color: hexToRgb(color) };
  }

  private geometryOf(gl: WebGL2RenderingContext, doc: ProjectDoc, mesh: CustomNode): GeometryEntry | null {
    const assetId = propString(mesh.props.asset, '');
    const geometryName = propString(mesh.props.geometry, 'box');
    const cacheKey = assetId !== '' ? `asset:${assetId}` : `builtin:${geometryName}`;
    const assetData = assetId !== '' ? doc.assets[assetId]?.data : undefined;
    const dataLength = assetData?.byteLength ?? 0;
    const cached = this.geometryCache.get(cacheKey);
    if (cached !== undefined && (assetId === '' || cached.dataLength === dataLength)) {
      return cached.failed ? null : cached;
    }

    let geometry: GeometryData;
    if (assetId !== '') {
      if (assetData === undefined || assetData.byteLength === 0) return null; // 资源未就绪：本帧跳过
      try {
        geometry = parseGltf(assetData);
      } catch (err) {
        console.warn(`[module-3d] 模型解析失败（${assetId}）:`, err instanceof Error ? err.message : String(err));
        // 缓存失败占位（dataLength 相同期间不重试；资源更新后自动重试）
        this.geometryCache.set(cacheKey, {
          failed: true, dataLength, vao: null, positionBuf: null, normalBuf: null, indexBuf: null, indexCount: 0, indexType: 0,
        });
        return null;
      }
    } else {
      geometry = builtinGeometry(geometryName);
    }
    const entry = this.uploadGeometry(gl, geometry, dataLength);
    if (entry === null) return null;
    this.geometryCache.set(cacheKey, entry);
    return entry;
  }

  private uploadGeometry(gl: WebGL2RenderingContext, geometry: GeometryData, dataLength: number): GeometryEntry | null {
    const vao = gl.createVertexArray();
    const positionBuf = createArrayBuffer(gl, geometry.positions);
    const normalBuf = createArrayBuffer(gl, geometry.normals);
    const indexBuf = createElementBuffer(gl, geometry.indices);
    const program = this.program;
    if (vao === null || positionBuf === null || normalBuf === null || indexBuf === null || program === null) {
      if (vao !== null) gl.deleteVertexArray(vao);
      if (positionBuf !== null) gl.deleteBuffer(positionBuf);
      if (normalBuf !== null) gl.deleteBuffer(normalBuf);
      if (indexBuf !== null) gl.deleteBuffer(indexBuf);
      return null;
    }
    const posLoc = gl.getAttribLocation(program, 'a_position');
    const nrmLoc = gl.getAttribLocation(program, 'a_normal');
    if (posLoc < 0 || nrmLoc < 0) {
      gl.deleteVertexArray(vao);
      gl.deleteBuffer(positionBuf);
      gl.deleteBuffer(normalBuf);
      gl.deleteBuffer(indexBuf);
      return null;
    }
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, positionBuf);
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, normalBuf);
    gl.enableVertexAttribArray(nrmLoc);
    gl.vertexAttribPointer(nrmLoc, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuf);
    gl.bindVertexArray(null);
    return {
      failed: false,
      dataLength,
      vao,
      positionBuf,
      normalBuf,
      indexBuf,
      indexCount: geometry.indices.length,
      indexType: geometry.indices instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT,
    };
  }
}

// ---------- 场景收集（纯函数，供渲染与测试复用） ----------

/** 深度优先收集场景后代自定义节点（scene.order 顺序；不进入嵌套场景）。 */
export function collectSceneCustomNodes(doc: ProjectDoc, sceneId: string): CustomNode[] {
  const out: CustomNode[] = [];
  const visit = (parentId: string, depth: number): void => {
    if (depth > 64) return; // 环防御
    for (const child of childrenOf(doc, parentId)) {
      if (child.type === 'scene') continue; // 嵌套场景的节点属于那个场景
      if (isCustomNode(child) && (child.type === 'mesh' || child.type === 'light')) out.push(child);
      visit(child.id, depth + 1);
    }
  };
  visit(sceneId, 0);
  return out;
}

interface LightingState {
  dir: [number, number, number];
  color: [number, number, number];
  ambient: [number, number, number];
}

/** light 节点 → 灯光 uniforms：首个 directional 定方向，颜色×强度累加；无灯默认白光。 */
export function collectLighting(lights: readonly CustomNode[]): LightingState {
  const state: LightingState = {
    dir: DEFAULT_LIGHT_DIR,
    color: [0, 0, 0],
    ambient: [0, 0, 0],
  };
  let hasLight = false;
  for (const light of lights) {
    const type = propString(light.props.lightType, 'directional');
    const color = hexToRgb(propString(light.props.color, '#ffffff'));
    const docIntensity = propNumber(light.props.intensity, 1);
    const runtimeIntensity = nodeEffectOf(light.id, LIGHT_EFFECT_KEYS.intensity);
    const runtimeColor = nodeEffectOf(light.id, LIGHT_EFFECT_KEYS.color);
    const intensity = runtimeIntensity ?? docIntensity;
    const rgb = runtimeColor !== undefined ? hexToRgb(numberColorToHex(runtimeColor)) : color;
    hasLight = true;
    if (type === 'ambient') {
      state.ambient = [
        state.ambient[0] + rgb[0] * intensity * 0.5,
        state.ambient[1] + rgb[1] * intensity * 0.5,
        state.ambient[2] + rgb[2] * intensity * 0.5,
      ];
    } else {
      state.color = [
        state.color[0] + rgb[0] * intensity,
        state.color[1] + rgb[1] * intensity,
        state.color[2] + rgb[2] * intensity,
      ];
    }
  }
  if (!hasLight) return { dir: DEFAULT_LIGHT_DIR, color: [1, 1, 1], ambient: [0.25, 0.25, 0.25] };
  return state;
}

function propNumber(value: Value | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function propString(value: Value | undefined, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}
