/**
 * 顶点数据：内置几何体（box 24 顶点法线 / plane XZ 地面 / sphere 16 分段）与 GLTF 解析。
 *
 * GLTF 支持（v1，够用即可）：
 * - .gltf JSON：POSITION/NORMAL/indices accessor 解码；buffer 仅支持 data: URI（embedded）。
 * - .glb 二进制：12 字节头 + JSON/BIN chunk；BIN chunk 即 embedded buffer。
 * - 外部 buffer（外部文件引用）不支持，报可读错误。
 * - 缺 NORMAL 以 (0,0,1) 兜底；缺 indices 生成顺序索引。
 */

export interface GeometryData {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint16Array | Uint32Array;
}

// ---------- 内置几何体 ----------

/** 立方体：6 面 × 4 顶点 = 24 顶点（每面独立法线），36 索引。size 为半边长。 */
export function boxGeometry(size = 0.5): GeometryData {
  const s = size > 0 ? size : 0.5;
  // 每面：法线 + 四角（逆时针，从法线方向看）
  const faces: ReadonlyArray<{ n: [number, number, number]; v: ReadonlyArray<[number, number, number]> }> = [
    { n: [0, 0, 1], v: [[-s, -s, s], [s, -s, s], [s, s, s], [-s, s, s]] }, // 前 +Z
    { n: [0, 0, -1], v: [[s, -s, -s], [-s, -s, -s], [-s, s, -s], [s, s, -s]] }, // 后 -Z
    { n: [1, 0, 0], v: [[s, -s, s], [s, -s, -s], [s, s, -s], [s, s, s]] }, // 右 +X
    { n: [-1, 0, 0], v: [[-s, -s, -s], [-s, -s, s], [-s, s, s], [-s, s, -s]] }, // 左 -X
    { n: [0, 1, 0], v: [[-s, s, s], [s, s, s], [s, s, -s], [-s, s, -s]] }, // 上 +Y
    { n: [0, -1, 0], v: [[-s, -s, -s], [s, -s, -s], [s, -s, s], [-s, -s, s]] }, // 下 -Y
  ];
  const positions = new Float32Array(6 * 4 * 3);
  const normals = new Float32Array(6 * 4 * 3);
  const indices = new Uint16Array(6 * 6);
  let p = 0;
  let i = 0;
  for (const face of faces) {
    for (const vert of face.v) {
      positions[p] = vert[0];
      positions[p + 1] = vert[1];
      positions[p + 2] = vert[2];
      normals[p] = face.n[0];
      normals[p + 1] = face.n[1];
      normals[p + 2] = face.n[2];
      p += 3;
    }
    const base = (i / 6) * 4;
    indices[i++] = base;
    indices[i++] = base + 1;
    indices[i++] = base + 2;
    indices[i++] = base;
    indices[i++] = base + 2;
    indices[i++] = base + 3;
  }
  return { positions, normals, indices };
}

/** 地面平面：XZ 平面（法线 +Y），4 顶点 6 索引。size 为半宽。 */
export function planeGeometry(size = 0.5): GeometryData {
  const s = size > 0 ? size : 0.5;
  return {
    positions: new Float32Array([-s, 0, s, s, 0, s, s, 0, -s, -s, 0, -s]),
    normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
    indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
  };
}

/** UV 球：segments 段（默认 16），顶点 (segments+1)²，索引 segments²×6。radius 默认 0.5。 */
export function sphereGeometry(radius = 0.5, segments = 16): GeometryData {
  const seg = Math.max(3, Math.trunc(segments));
  const r = radius > 0 ? radius : 0.5;
  const rows = seg + 1;
  const cols = seg + 1;
  const positions = new Float32Array(rows * cols * 3);
  const normals = new Float32Array(rows * cols * 3);
  let p = 0;
  for (let i = 0; i < rows; i++) {
    const v = i / seg; // 0..1（顶到底）
    const phi = v * Math.PI;
    for (let j = 0; j < cols; j++) {
      const u = j / seg; // 0..1（绕 Y 一周）
      const theta = u * Math.PI * 2;
      const nx = Math.sin(phi) * Math.cos(theta);
      const ny = Math.cos(phi);
      const nz = Math.sin(phi) * Math.sin(theta);
      positions[p] = nx * r;
      positions[p + 1] = ny * r;
      positions[p + 2] = nz * r;
      normals[p] = nx;
      normals[p + 1] = ny;
      normals[p + 2] = nz;
      p += 3;
    }
  }
  const indices =
    rows * cols > 65535 ? new Uint32Array(seg * seg * 6) : new Uint16Array(seg * seg * 6);
  let t = 0;
  for (let i = 0; i < seg; i++) {
    for (let j = 0; j < seg; j++) {
      const a = i * cols + j;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      indices[t++] = a;
      indices[t++] = c;
      indices[t++] = b;
      indices[t++] = b;
      indices[t++] = c;
      indices[t++] = d;
    }
  }
  return { positions, normals, indices };
}

/** 内置几何体名单（mesh 节点 props.geometry 的枚举值）。 */
export const BUILTIN_GEOMETRIES: ReadonlyArray<'box' | 'plane' | 'sphere'> = ['box', 'plane', 'sphere'];

/** 按名取内置几何体；未知名字回退立方体。 */
export function builtinGeometry(name: string): GeometryData {
  switch (name) {
    case 'plane':
      return planeGeometry();
    case 'sphere':
      return sphereGeometry();
    default:
      return boxGeometry();
  }
}

// ---------- GLTF ----------

const GLB_MAGIC = 0x46546c67; // 'glTF'
const CHUNK_JSON = 0x4e4f534a; // 'JSON'
const CHUNK_BIN = 0x004e4942; // 'BIN\0'
const COMPONENT_FLOAT = 5126;
const COMPONENT_UNSIGNED_INT = 5125;
const COMPONENT_UNSIGNED_SHORT = 5123;
const COMPONENT_SHORT = 5122;
const COMPONENT_UNSIGNED_BYTE = 5121;
const COMPONENT_BYTE = 5120;

const TYPE_COMPONENTS: Readonly<Record<string, number>> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
const COMPONENT_BYTES: Readonly<Record<number, number>> = {
  [COMPONENT_FLOAT]: 4,
  [COMPONENT_UNSIGNED_INT]: 4,
  [COMPONENT_UNSIGNED_SHORT]: 2,
  [COMPONENT_SHORT]: 2,
  [COMPONENT_UNSIGNED_BYTE]: 1,
  [COMPONENT_BYTE]: 1,
};

interface GltfAccessor {
  bufferView?: number;
  byteOffset?: number;
  componentType: number;
  count: number;
  type: string;
}

interface GltfBufferView {
  buffer: number;
  byteOffset?: number;
  byteLength: number;
  byteStride?: number;
}

interface GltfJson {
  scenes?: ReadonlyArray<{ nodes?: readonly number[] }>;
  nodes?: ReadonlyArray<{ mesh?: number }>;
  meshes?: ReadonlyArray<{ primitives?: ReadonlyArray<{ attributes: Record<string, number>; indices?: number }> }>;
  accessors?: readonly GltfAccessor[];
  bufferViews?: readonly GltfBufferView[];
  buffers?: ReadonlyArray<{ uri?: string; byteLength?: number }>;
}

function base64ToBytes(text: string): Uint8Array {
  const normalized = text.replace(/[^A-Za-z0-9+/=]/g, '');
  const out = new Uint8Array(Math.floor((normalized.length * 3) / 4));
  let o = 0;
  let buffer = 0;
  let bits = 0;
  for (const ch of normalized) {
    if (ch === '=') break;
    const code = ch.charCodeAt(0);
    let d: number;
    if (code >= 65 && code <= 90) d = code - 65;
    else if (code >= 97 && code <= 122) d = code - 97 + 26;
    else if (code >= 48 && code <= 57) d = code - 48 + 52;
    else if (ch === '+') d = 62;
    else if (ch === '/') d = 63;
    else continue;
    buffer = (buffer << 6) | d;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (buffer >> bits) & 0xff;
    }
  }
  return out.subarray(0, o);
}

/** 解析 GLTF/GLB 字节为网格数据（首个场景首个网格的首个 primitive）。失败抛可读中文错误。 */
export function parseGltf(bytes: Uint8Array): GeometryData {
  const { json, binChunk } = parseGltfContainer(bytes);
  const position = firstPrimitive(json);
  const accessors = json.accessors ?? [];
  const bufferViews = json.bufferViews ?? [];
  const buffers = json.buffers ?? [];

  const posAccessor = accessors[position.attributes.POSITION];
  if (posAccessor === undefined) throw new Error('GLTF 网格缺少 POSITION 属性');
  const positions = readAccessorFloats(posAccessor, bufferViews, buffers, binChunk, 3);
  if (positions.length / 3 !== posAccessor.count) {
    throw new Error('GLTF POSITION 数量与 accessor.count 不一致');
  }

  const normalAccessor = position.attributes.NORMAL !== undefined ? accessors[position.attributes.NORMAL] : undefined;
  let normals: Float32Array;
  if (normalAccessor !== undefined) {
    normals = readAccessorFloats(normalAccessor, bufferViews, buffers, binChunk, 3);
  } else {
    // 缺法线：统一 (0,0,1) 兜底（光照退化为正面常亮，比丢网格好）
    normals = new Float32Array(positions.length);
    for (let i = 2; i < normals.length; i += 3) normals[i] = 1;
  }

  let indices: Uint16Array | Uint32Array;
  if (position.indices !== undefined) {
    const idxAccessor = accessors[position.indices];
    if (idxAccessor === undefined) throw new Error('GLTF indices accessor 不存在');
    indices = readAccessorIndices(idxAccessor, bufferViews, buffers, binChunk);
  } else {
    // 非索引网格：生成顺序索引
    const count = positions.length / 3;
    indices = count > 65535 ? new Uint32Array(count) : new Uint16Array(count);
    for (let i = 0; i < count; i++) indices[i] = i;
  }
  return { positions, normals, indices };
}

/** 拆出 JSON 与（.glb 的）BIN chunk。 */
function parseGltfContainer(bytes: Uint8Array): { json: GltfJson; binChunk: Uint8Array | null } {
  if (bytes.byteLength < 12) throw new Error('GLTF 数据不完整（小于 12 字节头）');
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (header.getUint32(0, true) !== GLB_MAGIC) {
    // 纯 JSON .gltf
    let text: string;
    try {
      text = new TextDecoder().decode(bytes);
    } catch {
      throw new Error('GLTF 文本解码失败（不是 UTF-8）');
    }
    return { json: parseJsonSafe(text), binChunk: null };
  }
  let offset = 12;
  let json: GltfJson | null = null;
  let binChunk: Uint8Array | null = null;
  while (offset + 8 <= bytes.byteLength) {
    const chunkLength = header.getUint32(offset, true);
    const chunkType = header.getUint32(offset + 4, true);
    const start = offset + 8;
    const end = start + chunkLength;
    if (end > bytes.byteLength) throw new Error('GLB chunk 长度越界（文件不完整）');
    const body = bytes.subarray(start, end);
    if (chunkType === CHUNK_JSON) {
      try {
        // chunk 末尾可能有对齐填充（NUL 或空格）：JSON.parse 前剥掉
        const text = new TextDecoder().decode(body).replace(/[\u0000\s]+$/, '');
        json = parseJsonSafe(text);
      } catch (err) {
        throw err instanceof Error ? err : new Error('GLB JSON chunk 解析失败');
      }
    } else if (chunkType === CHUNK_BIN) {
      binChunk = body;
    }
    offset = end + ((4 - (chunkLength % 4)) % 4); // 4 字节对齐
  }
  if (json === null) throw new Error('GLB 缺少 JSON chunk');
  return { json, binChunk };
}

function parseJsonSafe(text: string): GltfJson {
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null) throw new Error('GLTF 根节点不是对象');
    return parsed as GltfJson;
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('GLTF')) throw err;
    throw new Error('GLTF JSON 解析失败（不是有效的 .gltf/.glb 文件）');
  }
}

function firstPrimitive(json: GltfJson): { attributes: Record<string, number>; indices?: number } {
  const scene = json.scenes?.[0];
  const nodeIndices = scene?.nodes ?? [];
  if (nodeIndices.length === 0) throw new Error('GLTF 首场景没有节点');
  const walk = (ids: readonly number[], depth: number): number | null => {
    if (depth > 32) return null; // 防御深度环
    for (const id of ids) {
      const node = json.nodes?.[id];
      if (node === undefined) continue;
      if (node.mesh !== undefined && json.meshes?.[node.mesh] !== undefined) return node.mesh;
    }
    return null;
  };
  const meshIndex = walk(nodeIndices, 0);
  if (meshIndex === null || json.meshes?.[meshIndex] === undefined) {
    throw new Error('GLTF 首场景内没有网格（mesh）');
  }
  const mesh = json.meshes[meshIndex];
  const primitive = mesh.primitives?.[0];
  if (primitive === undefined) throw new Error('GLTF 网格没有 primitives');
  return primitive;
}

/** buffer 数据解析：data: URI 解码 / .glb BIN chunk / 外部文件报错。 */
function resolveBuffer(
  bufferIndex: number,
  buffers: readonly { uri?: string; byteLength?: number }[],
  binChunk: Uint8Array | null,
): Uint8Array {
  const buffer = buffers[bufferIndex];
  if (buffer === undefined) throw new Error(`GLTF buffer ${bufferIndex} 不存在`);
  const uri = buffer.uri;
  if (uri === undefined || uri === '') {
    if (binChunk === null) throw new Error('GLTF 引用了二进制 buffer，但 .glb 中没有 BIN chunk');
    return binChunk;
  }
  if (uri.startsWith('data:')) {
    const comma = uri.indexOf(',');
    if (comma < 0) throw new Error('GLTF data URI 缺少数据段');
    return base64ToBytes(uri.slice(comma + 1));
  }
  throw new Error(`GLTF 外部 buffer 暂不支持（${uri}）——请改用 .glb 或内嵌 data URI 的 .gltf`);
}

function readAccessorBytes(
  accessor: GltfAccessor,
  bufferViews: readonly GltfBufferView[],
  buffers: readonly { uri?: string; byteLength?: number }[],
  binChunk: Uint8Array | null,
): { data: Uint8Array; byteStride: number; componentBytes: number } {
  const comps = TYPE_COMPONENTS[accessor.type];
  if (comps === undefined) throw new Error(`GLTF accessor 类型不支持：${accessor.type}`);
  const componentBytes = COMPONENT_BYTES[accessor.componentType];
  if (componentBytes === undefined) throw new Error(`GLTF componentType 不支持：${accessor.componentType}`);
  const viewIndex = accessor.bufferView;
  if (viewIndex === undefined) throw new Error('GLTF accessor 缺少 bufferView（不支持 sparse accessor）');
  const view = bufferViews[viewIndex];
  if (view === undefined) throw new Error(`GLTF bufferView ${viewIndex} 不存在`);
  const bufferData = resolveBuffer(view.buffer, buffers, binChunk);
  const start = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const end = start + accessor.count * comps * componentBytes;
  if (end > bufferData.byteLength) throw new Error('GLTF accessor 数据越界（buffer 长度不足）');
  return {
    data: bufferData.subarray(start, end),
    byteStride: view.byteStride ?? comps * componentBytes,
    componentBytes,
  };
}

function readAccessorFloats(
  accessor: GltfAccessor,
  bufferViews: readonly GltfBufferView[],
  buffers: readonly { uri?: string; byteLength?: number }[],
  binChunk: Uint8Array | null,
  comps: number,
): Float32Array {
  const { data, byteStride, componentBytes } = readAccessorBytes(accessor, bufferViews, buffers, binChunk);
  const out = new Float32Array(accessor.count * comps);
  if (accessor.componentType !== COMPONENT_FLOAT) {
    throw new Error('GLTF 顶点属性仅支持 FLOAT（5126）componentType');
  }
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  for (let i = 0; i < accessor.count; i++) {
    for (let c = 0; c < comps; c++) {
      out[i * comps + c] = view.getFloat32(i * byteStride + c * componentBytes, true);
    }
  }
  return out;
}

function readAccessorIndices(
  accessor: GltfAccessor,
  bufferViews: readonly GltfBufferView[],
  buffers: readonly { uri?: string; byteLength?: number }[],
  binChunk: Uint8Array | null,
): Uint16Array | Uint32Array {
  const { data, byteStride } = readAccessorBytes(accessor, bufferViews, buffers, binChunk);
  const out: Uint16Array | Uint32Array =
    accessor.componentType === COMPONENT_UNSIGNED_INT ? new Uint32Array(accessor.count) : new Uint16Array(accessor.count);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  for (let i = 0; i < accessor.count; i++) {
    switch (accessor.componentType) {
      case COMPONENT_UNSIGNED_INT:
        (out as Uint32Array)[i] = view.getUint32(i * byteStride, true);
        break;
      case COMPONENT_UNSIGNED_SHORT:
        out[i] = view.getUint16(i * byteStride, true);
        break;
      case COMPONENT_SHORT:
        out[i] = view.getInt16(i * byteStride, true);
        break;
      case COMPONENT_UNSIGNED_BYTE:
        out[i] = view.getUint8(i * byteStride);
        break;
      case COMPONENT_BYTE:
        out[i] = view.getInt8(i * byteStride);
        break;
      default:
        throw new Error('GLTF 索引 componentType 不支持（需 uint16/uint32 等）');
    }
  }
  return out;
}
