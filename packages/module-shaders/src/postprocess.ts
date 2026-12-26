/**
 * 后处理链服务（v1，诚实实现）：
 *
 * Canvas2D 没有着色器 —— 后处理真正跑在 WebGL2 离屏画布上：
 * class PostPipeline 把 2D 舞台结果（CanvasImageSource：舞台 canvas / 位图）作为
 * 纹理 → 按链顺序逐个跑用户 fragment shader 的全屏 pass → 输出到目标 2D 上下文。
 * 任何失败（无 WebGL2 / 着色器编译失败 / 资源不可用）回退直绘（无后处理，
 * 功能不破坏）。
 *
 * 【effects 桥（post: 键约定）】后处理是场景级状态，不属于任何 target ——
 * v1 用模块级 post 状态（数值表，键与 target.effects 同约定）承载：
 *   post:enable:<shaderKey>   1 = 启用（shaderKey 为 shader id 或名字，解析见下）
 *   post:strength:<shaderKey> 强度（默认 1）
 *   post:param:<shaderKey>:<name>  其余数值参数
 * 积木（ff.shader）与材质面板（材质应用到后处理）都经 setPostEffect 写入；
 * enabledPostChain() 供渲染侧读取（启用顺序 = 写入顺序）。
 *
 * 【apps 集成点】编辑器 StagePanel 在 2D 舞台渲染完成后调用
 * attachPostPipeline({ scene }, () => stageCanvas)（见文件尾），每帧末把链应用到舞台画布。
 */
import type { ShaderAsset } from '@failfish-studio/core';
import { compileGLSL } from './compile/glsl';

// ---------- post 状态（effects 桥） ----------

const postEffects = new Map<string, number>();

export function postEnableKey(shaderKey: string): string {
  return `post:enable:${shaderKey}`;
}

export function postStrengthKey(shaderKey: string): string {
  return `post:strength:${shaderKey}`;
}

export function postParamKey(shaderKey: string, name: string): string {
  return `post:param:${shaderKey}:${name}`;
}

/** 写入一个 post 桥值（数值）。 */
export function setPostEffect(key: string, value: number): void {
  if (Number.isFinite(value)) postEffects.set(key, value);
}

/** 读取一个 post 桥值。 */
export function getPostEffect(key: string): number | undefined {
  return postEffects.get(key);
}

/** 全部 post 桥值快照（调试/测试）。 */
export function postEffectSnapshot(): Readonly<Record<string, number>> {
  return Object.fromEntries(postEffects);
}

/** 清空全部后处理（「禁用全部后处理」积木 / 模块卸载）。 */
export function clearPostEffects(): void {
  postEffects.clear();
}

/** 后处理链条目：shaderKey（id 或名字，由 resolveShader 解析）+ 数值参数 */
export interface PostChainEntry {
  shaderKey: string;
  params: Record<string, number>;
}

/** 读取已启用的后处理链（启用顺序 = 桥写入顺序）。 */
export function enabledPostChain(): PostChainEntry[] {
  const chain: PostChainEntry[] = [];
  const byKey = new Map<string, PostChainEntry>();
  for (const [key, value] of postEffects) {
    if (!key.startsWith('post:enable:')) continue;
    if (value !== 1) continue;
    const shaderKey = key.slice('post:enable:'.length);
    const entry: PostChainEntry = { shaderKey, params: {} };
    chain.push(entry);
    byKey.set(shaderKey, entry);
  }
  for (const [key, value] of postEffects) {
    if (key.startsWith('post:strength:')) {
      const entry = byKey.get(key.slice('post:strength:'.length));
      if (entry !== undefined) entry.params.u_strength = value;
    } else if (key.startsWith('post:param:')) {
      const rest = key.slice('post:param:'.length);
      const sep = rest.lastIndexOf(':');
      if (sep > 0) {
        const entry = byKey.get(rest.slice(0, sep));
        if (entry !== undefined) entry.params[rest.slice(sep + 1)] = value;
      }
    }
  }
  return chain;
}

// ---------- PostPipeline ----------

const QUAD_VERTICES = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);

const FULLSCREEN_VERTEX = [
  '#version 300 es',
  'precision highp float;',
  'in vec2 a_position;',
  'out vec2 v_uv;',
  'void main() {',
  '  v_uv = a_position * 0.5 + 0.5;',
  '  gl_Position = vec4(a_position, 0.0, 1.0);',
  '}',
].join('\n');

interface PassProgram {
  program: WebGLProgram;
  uniforms: Map<string, WebGLUniformLocation | null>;
}

export class PostPipeline {
  private gl: WebGL2RenderingContext | null = null;
  private glCanvas: HTMLCanvasElement | OffscreenCanvas | null = null;
  private programs = new Map<string, PassProgram>();
  private vao: WebGLVertexArrayObject | null = null;
  private quadBuf: WebGLBuffer | null = null;
  private disposed = false;

  /**
   * @param resolveShader 把链条目的 shaderKey（shader id 或名字）解析为 ShaderAsset；
   *        解析不到的条目跳过（不破坏链上其余 pass）。
   */
  constructor(private resolveShader: (shaderKey: string) => ShaderAsset | null) {}

  /**
   * 把 source 经链上全部 pass 处理后绘制到 target。
   * 链为空 / 任何失败 → 直绘 source（无后处理，功能不破坏）。
   * 含 u_texel_size uniform 的着色器（内置模糊）自动跑两遍（水平 + 垂直 = 两 pass 高斯）。
   */
  render(source: CanvasImageSource, target: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | OffscreenCanvas): void {
    if (this.disposed) {
      drawDirect(source, target);
      return;
    }
    const chain = enabledPostChain();
    if (chain.length === 0) {
      drawDirect(source, target);
      return;
    }
    const width = imageWidth(source);
    const height = imageHeight(source);
    if (width <= 0 || height <= 0) {
      drawDirect(source, target);
      return;
    }
    const ctx = this.ensureContext(width, height);
    if (ctx === null) {
      drawDirect(source, target);
      return;
    }
    try {
      let texture = this.uploadTexture(ctx, source, width, height);
      if (texture === null) {
        drawDirect(source, target);
        return;
      }
      for (const entry of chain) {
        const shader = this.resolveShader(entry.shaderKey);
        if (shader === null) continue;
        const pass = this.programOf(ctx, shader);
        if (pass === null) continue;
        const runs: Array<Record<string, number> | undefined> = usesTexelSize(shader)
          ? [{ u_texel_size: 0 }, { u_texel_size: 1 }] // 两 pass：水平 → 垂直
          : [undefined];
        for (const run of runs) {
          const next = this.runPass(ctx, texture, pass, shader, entry.params, run, width, height);
          if (next === null) continue;
          ctx.deleteTexture(texture);
          texture = next;
        }
      }
      // 输出到目标 2D 上下文
      drawDirect(this.glCanvas as CanvasImageSource, target);
    } catch {
      drawDirect(source, target);
    }
  }

  /** 释放 GL 资源（幂等）。 */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const gl = this.gl;
    if (gl !== null) {
      for (const pass of this.programs.values()) gl.deleteProgram(pass.program);
      this.programs.clear();
      if (this.quadBuf !== null) gl.deleteBuffer(this.quadBuf);
      if (this.vao !== null) gl.deleteVertexArray(this.vao);
      try {
        gl.getExtension('WEBGL_lose_context')?.loseContext();
      } catch {
        // 扩展缺失忽略
      }
    }
    this.gl = null;
    this.glCanvas = null;
  }

  // ---------- 内部 ----------

  private ensureContext(width: number, height: number): WebGL2RenderingContext | null {
    if (this.gl !== null) {
      if (this.glCanvas !== null && (this.glCanvas.width !== width || this.glCanvas.height !== height)) {
        this.glCanvas.width = width;
        this.glCanvas.height = height;
      }
      return this.gl;
    }
    try {
      const canvas =
        typeof document !== 'undefined' && typeof document.createElement === 'function'
          ? document.createElement('canvas')
          : typeof OffscreenCanvas !== 'undefined'
            ? new OffscreenCanvas(width, height)
            : null;
      if (canvas === null) return null;
      canvas.width = width;
      canvas.height = height;
      const gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true });
      if (gl === null) return null;
      this.glCanvas = canvas;
      this.gl = gl;
      // 全屏四边形
      this.vao = gl.createVertexArray();
      this.quadBuf = gl.createBuffer();
      if (this.vao === null || this.quadBuf === null) return null;
      gl.bindVertexArray(this.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
      gl.bufferData(gl.ARRAY_BUFFER, QUAD_VERTICES, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.bindVertexArray(null);
      return gl;
    } catch {
      return null;
    }
  }

  private uploadTexture(gl: WebGL2RenderingContext, source: CanvasImageSource, width: number, height: number): WebGLTexture | null {
    const texture = gl.createTexture();
    if (texture === null) return null;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    // CanvasImageSource 含 SVGImageElement（WebGL 纹理不接受）：真正上传失败时上层
    // try/catch 回退直绘，这里统一收窄到 TexImageSource
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source as TexImageSource);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    void width;
    void height;
    return texture;
  }

  private programOf(gl: WebGL2RenderingContext, shader: ShaderAsset): PassProgram | null {
    const cacheKey = `${shader.id}:${shader.fragment.length}`;
    const cached = this.programs.get(cacheKey);
    if (cached !== undefined) return cached;
    const result = compileGLSL(gl, { vertex: FULLSCREEN_VERTEX, fragment: shader.fragment });
    if (!result.ok) {
      console.warn('[module-shaders] 后处理着色器编译失败', result.errors.map((e) => e.message).join('；'));
      return null;
    }
    const uniforms = new Map<string, WebGLUniformLocation | null>();
    gl.useProgram(result.program);
    for (const param of shader.params) {
      uniforms.set(param.name, gl.getUniformLocation(result.program, param.name));
    }
    uniforms.set('u_texture', gl.getUniformLocation(result.program, 'u_texture'));
    uniforms.set('u_texel_size', gl.getUniformLocation(result.program, 'u_texel_size'));
    const pass: PassProgram = { program: result.program, uniforms };
    this.programs.set(cacheKey, pass);
    return pass;
  }

  /** 跑一个全屏 pass；返回下一跳输入纹理（失败返回 null）。 */
  private runPass(
    gl: WebGL2RenderingContext,
    input: WebGLTexture,
    pass: PassProgram,
    shader: ShaderAsset,
    params: Record<string, number>,
    direction: Record<string, number> | undefined,
    width: number,
    height: number,
  ): WebGLTexture | null {
    // 输出帧缓冲
    const outTexture = gl.createTexture();
    const fbo = gl.createFramebuffer();
    if (outTexture === null || fbo === null) {
      if (outTexture !== null) gl.deleteTexture(outTexture);
      if (fbo !== null) gl.deleteFramebuffer(fbo);
      return null;
    }
    gl.bindTexture(gl.TEXTURE_2D, outTexture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, outTexture, 0);
    gl.viewport(0, 0, width, height);

    gl.useProgram(pass.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, input);
    gl.uniform1i(pass.uniforms.get('u_texture') ?? null, 0);
    if (direction?.u_texel_size === 0) gl.uniform2f(pass.uniforms.get('u_texel_size') ?? null, 1 / width, 0);
    else if (direction?.u_texel_size === 1) gl.uniform2f(pass.uniforms.get('u_texel_size') ?? null, 0, 1 / height);
    // 参数：数值直传；其余按声明参数名写入（缺省用默认值）
    for (const param of shader.params) {
      if (param.name === 'u_texel_size' || param.name === 'u_texture') continue;
      const value = params[param.name];
      const loc = pass.uniforms.get(param.name) ?? null;
      if (loc === null) continue;
      if (value !== undefined) gl.uniform1f(loc, value);
      else if (typeof param.default === 'number') gl.uniform1f(loc, param.default);
    }
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fbo);
    // 把结果绘制回 GL 画布（供最终输出 / 下一次以 glCanvas 为源）
    gl.bindTexture(gl.TEXTURE_2D, outTexture);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
    return outTexture;
  }
}

/** 着色器是否需要 texel 方向 uniform（内置模糊等两 pass 类着色器的判定）。 */
function usesTexelSize(shader: ShaderAsset): boolean {
  return shader.fragment.includes('u_texel_size');
}

function drawDirect(
  source: CanvasImageSource,
  target: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | OffscreenCanvas,
): void {
  const c =
    typeof CanvasRenderingContext2D !== 'undefined' && target instanceof CanvasRenderingContext2D
      ? target
      : typeof OffscreenCanvasRenderingContext2D !== 'undefined' && target instanceof OffscreenCanvasRenderingContext2D
        ? target
        : (target as OffscreenCanvas).getContext('2d');
  if (c === null) return;
  const w = imageWidth(source);
  const h = imageHeight(source);
  if (w > 0 && h > 0) c.drawImage(source, 0, 0, w, h);
}

function imageWidth(source: CanvasImageSource): number {
  const w = (source as { width?: number }).width;
  return typeof w === 'number' ? w : 0;
}

function imageHeight(source: CanvasImageSource): number {
  const h = (source as { height?: number }).height;
  return typeof h === 'number' ? h : 0;
}

// ---------- apps 集成点 ----------

/** attachPostPipeline 需要的运行时最小面（结构兼容 engine 的 SceneRuntime 场景回调） */
export interface PostRuntimeLike {
  scene: {
    /** 每帧回调注册（SceneRuntime.onFrame 同形） */
    onFrame?: (cb: () => void) => () => void;
  };
}

/**
 * 挂接后处理：每帧末把已启用链应用到舞台画布（原地：canvas → GL pass → 画回 canvas）。
 * apps 集成（编辑器 StagePanel 渲染完成后）：
 *   const detach = attachPostPipeline({ scene: runtime.scene }, () => canvasRef.current);
 * 返回解除函数。
 */
export function attachPostPipeline(
  runtime: PostRuntimeLike,
  getCanvas: () => HTMLCanvasElement | null,
  resolveShader: (shaderKey: string) => ShaderAsset | null,
): () => void {
  const pipeline = new PostPipeline(resolveShader);
  const apply = (): void => {
    const canvas = getCanvas();
    if (canvas === null) return;
    try {
      const ctx = canvas.getContext('2d');
      if (ctx !== null) pipeline.render(canvas, ctx);
    } catch {
      // 后处理失败绝不影响舞台本体（pipeline 内部亦有直绘回退）
    }
  };
  const off = runtime.scene.onFrame?.(apply) ?? null;
  return () => {
    off?.();
    pipeline.dispose();
  };
}
