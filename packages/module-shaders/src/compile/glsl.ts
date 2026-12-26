/**
 * WebGL2 着色器编译服务。
 *
 * - compileGLSL(gl, { vertex, fragment })：编译 + 链接；日志解析为带行列的结构化错误。
 * - parseGlslErrors(log)：纯函数，解析 `ERROR: <id>:<line>[:<col>]: <message>`，
 *   行列从 1 起（0 = 无信息）；多行日志逐条解析；无法解析的行并入 message。
 * 浏览器态由面板「编译」按钮调用；node 测试态只测 parseGlslErrors。
 */

export interface GlslError {
  line: number;
  column: number;
  message: string;
}

export type CompileGlslResult =
  | { ok: true; program: WebGLProgram }
  | { ok: false; errors: GlslError[]; log: string };

/** 解析编译/链接日志中的行列与消息（纯函数，可测）。 */
export function parseGlslErrors(log: string): GlslError[] {
  const errors: GlslError[] = [];
  const re = /ERROR:\s*\d+:(\d+)(?::(\d+))?\s*:\s*([^\n]*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(log)) !== null) {
    errors.push({
      line: Math.max(0, Math.trunc(Number(m[1]))),
      column: m[2] !== undefined ? Math.max(0, Math.trunc(Number(m[2]))) : 0,
      message: (m[3] ?? '').trim(),
    });
  }
  return errors;
}

function compileShader(
  gl: WebGL2RenderingContext,
  type: number,
  source: string,
  label: string,
): { ok: true; shader: WebGLShader } | { ok: false; errors: GlslError[]; log: string } {
  const shader = gl.createShader(type);
  if (shader === null) {
    return {
      ok: false,
      errors: [{ line: 0, column: 0, message: `无法创建${label}着色器对象（上下文可能已丢失）` }],
      log: '',
    };
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS) === true) {
    return { ok: true, shader };
  }
  const log = gl.getShaderInfoLog(shader) ?? '';
  gl.deleteShader(shader);
  const parsed = parseGlslErrors(log);
  const errors: GlslError[] =
    parsed.length > 0
      ? parsed
      : [{ line: 0, column: 0, message: `${label}着色器编译失败：${log.trim() || '无日志'}` }];
  return { ok: false, errors, log };
}

/**
 * 编译 GLSL（vertex + fragment）并链接为 program。
 * 失败返回错误列表（行列已映射到源码位置）与原始日志，不抛出。
 */
export function compileGLSL(gl: WebGL2RenderingContext, source: { vertex: string; fragment: string }): CompileGlslResult {
  const vs = compileShader(gl, gl.VERTEX_SHADER, source.vertex, '顶点');
  if (!vs.ok) return { ok: false, errors: vs.errors, log: vs.log };
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, source.fragment, '片元');
  if (!fs.ok) {
    gl.deleteShader(vs.shader);
    return { ok: false, errors: fs.errors, log: fs.log };
  }
  const program = gl.createProgram();
  if (program === null) {
    gl.deleteShader(vs.shader);
    gl.deleteShader(fs.shader);
    return { ok: false, errors: [{ line: 0, column: 0, message: '无法创建程序对象' }], log: '' };
  }
  gl.attachShader(program, vs.shader);
  gl.attachShader(program, fs.shader);
  gl.linkProgram(program);
  gl.deleteShader(vs.shader);
  gl.deleteShader(fs.shader);
  if (gl.getProgramParameter(program, gl.LINK_STATUS) === true) {
    return { ok: true, program };
  }
  const log = gl.getProgramInfoLog(program) ?? '';
  gl.deleteProgram(program);
  return {
    ok: false,
    errors: [{ line: 0, column: 0, message: `链接失败：${log.trim() || '未知原因'}` }],
    log,
  };
}
