/**
 * 预览小球几何（module-shaders 本地副本 —— module 层之间不互相 import，
 * module-3d 的 geometry 不能被本包引用；仅预览用，16 分段 UV 球）。
 */
export interface PreviewGeometry {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint16Array;
}

export function sphereGeometry(radius = 0.5, segments = 16): PreviewGeometry {
  const seg = Math.max(3, Math.trunc(segments));
  const rows = seg + 1;
  const cols = seg + 1;
  const positions = new Float32Array(rows * cols * 3);
  const normals = new Float32Array(rows * cols * 3);
  let p = 0;
  for (let i = 0; i < rows; i++) {
    const phi = (i / seg) * Math.PI;
    for (let j = 0; j < cols; j++) {
      const theta = (j / seg) * Math.PI * 2;
      const nx = Math.sin(phi) * Math.cos(theta);
      const ny = Math.cos(phi);
      const nz = Math.sin(phi) * Math.sin(theta);
      positions[p] = nx * radius;
      positions[p + 1] = ny * radius;
      positions[p + 2] = nz * radius;
      normals[p] = nx;
      normals[p + 1] = ny;
      normals[p + 2] = nz;
      p += 3;
    }
  }
  const indices = new Uint16Array(seg * seg * 6);
  let t = 0;
  for (let i = 0; i < seg; i++) {
    for (let j = 0; j < seg; j++) {
      const a = i * cols + j;
      indices[t++] = a;
      indices[t++] = a + cols;
      indices[t++] = a + 1;
      indices[t++] = a + 1;
      indices[t++] = a + cols;
      indices[t++] = a + cols + 1;
    }
  }
  return { positions, normals, indices };
}
