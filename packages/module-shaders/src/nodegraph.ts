/**
 * 节点式着色器图：
 *
 * interface ShaderGraph {
 *   nodes: Array<{ id; type: 'output'|'uniform'|'constant'|'add'|'multiply'|'texture'
 *                        |'uv'|'color'|'time'; params: Record<string, number|string> }>;
 *   links: Array<{ from: nodeId; fromPort; to: nodeId; toPort }>;
 * }
 *
 * - graphToGLSL(graph)：拓扑求值生成完整可编译的片元着色器（#version 300 es）。
 *   端口值类型 float / vec4；add / multiply 双输入类型必须一致（简单类型检查，
 *   不匹配抛 ShaderGraphError，可读中文消息）；output 只接受 vec4。
 * - graphFromSource(source)：尽力而为 —— 识别 uniform 声明与主输出模式，还原出
 *   「uniform 节点 + output 节点」的骨架图；无法识别时返回 null（调用方保留源码）。
 *
 * 纯字符串 / 纯逻辑，node 环境可直测。
 */

export type ShaderGraphNodeType =
  | 'output'
  | 'uniform'
  | 'constant'
  | 'add'
  | 'multiply'
  | 'texture'
  | 'uv'
  | 'color'
  | 'time';

export interface ShaderGraphNode {
  id: string;
  type: ShaderGraphNodeType;
  params: Record<string, number | string>;
}

export interface ShaderGraphLink {
  from: string;
  fromPort: string;
  to: string;
  toPort: string;
}

export interface ShaderGraph {
  nodes: ShaderGraphNode[];
  links: ShaderGraphLink[];
}

/** 图求值/校验错误（可读中文消息；面板可直接展示） */
export class ShaderGraphError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ShaderGraphError';
  }
}

type PortType = 'float' | 'vec4';

interface EvaluatedNode {
  type: PortType;
  expr: string;
}

/** 生成图对应的完整片元着色器源码。类型不匹配 / 图结构错误时抛 ShaderGraphError。 */
export function graphToGLSL(graph: ShaderGraph): { fragment: string } {
  const nodes = new Map<string, ShaderGraphNode>();
  for (const node of graph.nodes) {
    if (nodes.has(node.id)) throw new ShaderGraphError(`节点 id 重复：${node.id}`);
    nodes.set(node.id, node);
  }
  // 输入端口索引：to 节点 + toPort → from 节点
  const inputs = new Map<string, Map<string, ShaderGraphNode>>();
  for (const link of graph.links) {
    if (!nodes.has(link.from) || !nodes.has(link.to)) {
      throw new ShaderGraphError(`连线引用了不存在的节点（${link.from} → ${link.to}）`);
    }
    const byPort = inputs.get(link.to) ?? new Map<string, ShaderGraphNode>();
    byPort.set(link.toPort, nodes.get(link.from)!);
    inputs.set(link.to, byPort);
  }

  const output = graph.nodes.find((n) => n.type === 'output');
  if (output === undefined) throw new ShaderGraphError('图缺少 output 节点');

  // uniform 声明收集（含 texture 采样器与 time）
  const declarations: string[] = [];
  const textures: string[] = [];
  let hasTime = false;
  let hasUv = false;
  for (const node of graph.nodes) {
    if (node.type === 'uniform') {
      const name = uniformNameOf(node);
      const type = uniformTypeOf(node);
      declarations.push(`uniform ${type} ${name};`);
    } else if (node.type === 'texture') {
      const name = String(node.params.name ?? 'u_texture');
      textures.push(name);
    } else if (node.type === 'time') {
      hasTime = true;
    } else if (node.type === 'uv') {
      hasUv = true;
    }
  }
  for (const name of [...new Set(textures)]) declarations.push(`uniform sampler2D ${name};`);
  if (hasTime) declarations.push('uniform float u_time;');
  if (!hasUv && graph.nodes.some((n) => n.type === 'texture')) {
    hasUv = true; // texture 采样需要 v_uv 输入存在
  }

  const evaluated = new Map<string, EvaluatedNode>();
  const evaluate = (nodeId: string, depth: number): EvaluatedNode => {
    if (evaluated.has(nodeId)) return evaluated.get(nodeId)!;
    if (depth > 256) throw new ShaderGraphError('图存在循环（求值深度超限）');
    const node = nodes.get(nodeId);
    if (node === undefined) throw new ShaderGraphError(`节点不存在：${nodeId}`);
    const inputOf = (port: string): EvaluatedNode => {
      const src = inputs.get(nodeId)?.get(port);
      if (src === undefined) throw new ShaderGraphError(`节点「${node.id}」的输入端口 ${port} 未连线`);
      return evaluate(src.id, depth + 1);
    };
    let result: EvaluatedNode;
    switch (node.type) {
      case 'output': {
        const value = inputOf('in');
        if (value.type !== 'vec4') throw new ShaderGraphError('output 节点需要 vec4 输入（float 不能直接输出）');
        result = value;
        break;
      }
      case 'uniform': {
        const type = uniformTypeOf(node);
        result = { type: type === 'float' ? 'float' : 'vec4', expr: uniformNameOf(node) };
        break;
      }
      case 'constant': {
        const value = Number(node.params.value ?? 0);
        result = { type: 'float', expr: formatFloat(Number.isFinite(value) ? value : 0) };
        break;
      }
      case 'time':
        result = { type: 'float', expr: 'u_time' };
        break;
      case 'uv':
        result = { type: 'vec4', expr: 'vec4(v_uv, 0.0, 1.0)' };
        break;
      case 'color': {
        const hex = String(node.params.color ?? '#ffffff');
        result = { type: 'vec4', expr: colorExpr(hex) };
        break;
      }
      case 'texture': {
        const uv = inputOf('uv');
        if (uv.type !== 'vec4') throw new ShaderGraphError(`texture 节点「${node.id}」的 uv 输入需要 vec4`);
        const name = String(node.params.name ?? 'u_texture');
        result = { type: 'vec4', expr: `texture(${name}, ${uv.expr}.xy)` };
        break;
      }
      case 'add':
      case 'multiply': {
        const a = inputOf('a');
        const b = inputOf('b');
        if (a.type !== b.type) {
          throw new ShaderGraphError(`节点「${node.id}」类型不匹配：${a.type} 与 ${b.type} 不能直接${node.type === 'add' ? '相加' : '相乘'}（需同为 float 或 vec4）`);
        }
        const op = node.type === 'add' ? '+' : '*';
        result = { type: a.type, expr: `(${a.expr} ${op} ${b.expr})` };
        break;
      }
      default:
        throw new ShaderGraphError(`未知节点类型：${(node as { type: string }).type}`);
    }
    evaluated.set(nodeId, result);
    return result;
  };

  const outExpr = evaluate(output.id, 0).expr;

  const lines: string[] = [
    '#version 300 es',
    'precision highp float;',
    ...(hasUv ? ['in vec2 v_uv;'] : []),
    ...declarations,
    'out vec4 outColor;',
    'void main() {',
    `  outColor = ${outExpr};`,
    '}',
  ];
  return { fragment: lines.join('\n') };
}

function uniformNameOf(node: ShaderGraphNode): string {
  const raw = String(node.params.name ?? '').trim();
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(raw) ? raw : 'u_value';
}

function uniformTypeOf(node: ShaderGraphNode): 'float' | 'vec4' {
  return node.params.type === 'float' ? 'float' : 'vec4';
}

function formatFloat(value: number): string {
  return Number.isInteger(value) ? `${value}.0` : String(value);
}

function colorExpr(hex: string): string {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(hex.trim());
  if (m === null) return 'vec4(1.0)';
  const n = Number.parseInt(m[1] ?? '', 16);
  const r = ((n >> 16) & 0xff) / 255;
  const g = ((n >> 8) & 0xff) / 255;
  const b = (n & 0xff) / 255;
  return `vec4(${r.toFixed(4)}, ${g.toFixed(4)}, ${b.toFixed(4)}, 1.0)`;
}

/**
 * 尽力从 GLSL 源码还原骨架图：识别 uniform 声明（float/vec2/vec3/vec4/sampler2D）
 * 与「outColor = …」主输出模式。失败（无 uniform、无输出模式）返回 null，
 * 调用方应保留原源码不做转换。
 */
export function graphFromSource(source: string): ShaderGraph | null {
  try {
    const uniformRe = /uniform\s+(float|vec2|vec3|vec4|sampler2D)\s+([A-Za-z_][A-Za-z0-9_]*)\s*;/g;
    const nodes: ShaderGraphNode[] = [];
    let m: RegExpExecArray | null;
    let idSeq = 0;
    while ((m = uniformRe.exec(source)) !== null) {
      const type = m[1] ?? '';
      const name = m[2] ?? '';
      if (type === 'sampler2D') {
        nodes.push({ id: `t${idSeq++}`, type: 'texture', params: { name } });
      } else if (type === 'float') {
        nodes.push({ id: `u${idSeq++}`, type: 'uniform', params: { name, type: 'float' } });
      } else {
        nodes.push({ id: `u${idSeq++}`, type: 'uniform', params: { name, type: 'vec4' } });
      }
    }
    const hasOutput = /\b(?:out_|gl_FragColor|outColor)\s*(?:\w*\s*)?=/.test(source) || /out\s+vec4\s+\w+/.test(source);
    if (nodes.length === 0 || !hasOutput) return null;
    nodes.push({ id: 'out', type: 'output', params: {} });
    return { nodes, links: [] }; // 骨架图：节点已还原，连线需用户手工搭建
  } catch {
    return null;
  }
}
