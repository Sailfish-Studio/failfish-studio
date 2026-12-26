/**
 * WebGL2 上下文封装（module-3d）。
 *
 * - acquire(canvas)：获取 WebGL2 上下文；失败（无 WebGL2 / 被禁用 / 非 DOM 环境）一律
 *   返回 null 且绝不抛出 —— 调用方（模块 UI）据此展示「WebGL2 不可用」，
 *   2D 编辑器路径不受任何影响。
 * - createProgram(gl, vs, fs)：编译 + 链接；着色器日志（`ERROR: 0:12: ...`）解析为
 *   带行号的结构化错误（中文规整），供编辑器高亮。
 * - createArrayBuffer / createElementBuffer / hexToRgb：attribute/uniform 绑定辅助。
 */
import type { Vec3 } from '@failfish-studio/engine';

const CONTEXT_OPTIONS: WebGLContextAttributes = { antialias: true, alpha: false, depth: true };

/** 编译/链接错误（行号从 1 起；0 = 无行号信息） */
export interface ShaderError {
  line: number;
  column: number;
  message: string;
}

export type CreateProgramResult =
  | { ok: true; program: WebGLProgram }
  | { ok: false; errors: ShaderError[]; log: string };

/** 是否具备 WebGL2 关键 API（duck 判定，node 测试环境可 mock） */
function isWebGL2Like(gl: unknown): gl is WebGL2RenderingContext {
  if (typeof gl !== 'object' || gl === null) return false;
  const g = gl as Partial<WebGL2RenderingContext>;
  return (
    typeof g.createProgram === 'function' &&
    typeof g.compileShader === 'function' &&
    typeof g.getShaderParameter === 'function' &&
    typeof g.drawElements === 'function' &&
    typeof g.createVertexArray === 'function'
  );
}

/** 获取 WebGL2 上下文；任何失败都返回 null（不抛出，模块自身 UI 负责提示）。 */
export function acquire(canvas: HTMLCanvasElement | OffscreenCanvas): WebGL2RenderingContext | null {
  try {
    const gl =
      typeof HTMLCanvasElement !== 'undefined' && canvas instanceof HTMLCanvasElement
        ? canvas.getContext('webgl2', CONTEXT_OPTIONS)
        : (canvas as OffscreenCanvas).getContext('webgl2', CONTEXT_OPTIONS);
    return isWebGL2Like(gl) ? gl : null;
  } catch {
    return null;
  }
}

/** 当前环境是否支持 WebGL2（探测用：临时 canvas + acquire；非浏览器为 false）。 */
export function detectWebGL2(): boolean {
  try {
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') return false;
    const probe = document.createElement('canvas');
    probe.width = 1;
    probe.height = 1;
    const gl = acquire(probe);
    if (gl !== null) {
      const lose = gl.getExtension('WEBGL_lose_context');
      lose?.loseContext();
    }
    return gl !== null;
  } catch {
    return false;
  }
}

/** 解析 `ERROR: <shaderId>:<line>[:<column>]: <message>` 格式的着色器日志（纯函数，可测）。 */
export function parseShaderErrors(log: string): ShaderError[] {
  const errors: ShaderError[] = [];
  const re = /ERROR:\s*\d+:(\d+)(?::(\d+))?\s*:\s*([^\n]*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(log)) !== null) {
    errors.push({
      line: Math.max(0, Math.trunc(Number(m[1]))),
      column: m[2] !== undefined ? Math.max(0, Math.trunc(Number(m[2]))) : 0,
      message: m[3] ?? '',
    });
  }
  return errors;
}

function compile(gl: WebGL2RenderingContext, type: number, source: string, label: string): { ok: true; shader: WebGLShader } | { ok: false; errors: ShaderError[]; log: string } {
  const shader = gl.createShader(type);
  if (shader === null) {
    return { ok: false, errors: [{ line: 0, column: 0, message: `无法创建${label}着色器对象（上下文可能已丢失）` }], log: '' };
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS) === true) {
    return { ok: true, shader };
  }
  const log = gl.getShaderInfoLog(shader) ?? '';
  gl.deleteShader(shader);
  const parsed = parseShaderErrors(log);
  const errors = parsed.length > 0 ? parsed : [{ line: 0, column: 0, message: `${label}着色器编译失败` }];
  return { ok: false, errors: [{ line: 0, column: 0, message: `${label}着色器编译失败：` }, ...errors], log };
}

/**
 * 编译并链接 vs/fs 程序。
 * 失败返回规整后的错误列表（含中文前缀与原始日志），成功返回 program。
 */
export function createProgram(gl: WebGL2RenderingContext, vsSource: string, fsSource: string): CreateProgramResult {
  const vs = compile(gl, gl.VERTEX_SHADER, vsSource, '顶点');
  if (!vs.ok) return { ok: false, errors: vs.errors, log: vs.log };
  const fs = compile(gl, gl.FRAGMENT_SHADER, fsSource, '片元');
  if (!fs.ok) {
    gl.deleteShader(vs.shader);
    return { ok: false, errors: fs.errors, log: fs.log };
  }
  const program = gl.createProgram();
  if (program === null) {
    gl.deleteShader(vs.shader);
    gl.deleteShader(fs.shader);
    return { ok: false, errors: [{ line: 0, column: 0, message: '无法创建程序对象（上下文可能已丢失）' }], log: '' };
  }
  gl.attachShader(program, vs.shader);
  gl.attachShader(program, fs.shader);
  gl.linkProgram(program);
  // attach 后即可删除（已链接的 program 持有引用）
  gl.deleteShader(vs.shader);
  gl.deleteShader(fs.shader);
  if (gl.getProgramParameter(program, gl.LINK_STATUS) === true) {
    return { ok: true, program };
  }
  const log = gl.getProgramInfoLog(program) ?? '';
  gl.deleteProgram(program);
  return {
    ok: false,
    errors: [{ line: 0, column: 0, message: `程序链接失败：${log.trim() || '未知原因'}` }],
    log,
  };
}

/** 创建浮点数组缓冲（attribute 数据）。 */
export function createArrayBuffer(gl: WebGL2RenderingContext, data: Float32Array): WebGLBuffer | null {
  const buffer = gl.createBuffer();
  if (buffer === null) return null;
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);
  return buffer;
}

/** 创建索引缓冲（element array）。 */
export function createElementBuffer(gl: WebGL2RenderingContext, data: Uint16Array | Uint32Array): WebGLBuffer | null {
  const buffer = gl.createBuffer();
  if (buffer === null) return null;
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, data, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
  return buffer;
}

/** '#rrggbb' → [r, g, b]（0..1）；非法输入返回白色。 */
export function hexToRgb(hex: string): Vec3 {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(hex.trim());
  if (m === null) return [1, 1, 1];
  const n = Number.parseInt(m[1] ?? '', 16);
  return [((n >> 16) & 0xff) / 255, ((n >> 8) & 0xff) / 255, (n & 0xff) / 255];
}
