/**
 * 列主序 4x4 矩阵数学（Float32Array，可直接上传 WebGL uniform）。
 *
 * 约定：
 * - 列主序存储：m[col * 4 + row]，与 WebGL/OpenGL 一致。
 * - 向量为列向量，变换按右乘：v' = M · v。
 * - multiply(a, b) = a · b，即 b 先作用于向量、a 后作用。
 * - 3D 采用右手坐标系：+X 右、+Y 上、+Z 朝向观察者；相机默认看向 -Z。
 * - 除 invert 外所有函数在退化输入（near === far 等）下不做事先校验，调用方需保证合法。
 */
export type Mat4 = Float32Array;
export type Vec3 = [number, number, number];

/** 单位矩阵 */
export function identity(out: Mat4 = new Float32Array(16)): Mat4 {
  out.fill(0);
  out[0] = 1;
  out[5] = 1;
  out[10] = 1;
  out[15] = 1;
  return out;
}

/** out = a · b。out 可以与 a 或 b 为同一数组（先读后写）。 */
export function multiply(a: Mat4, b: Mat4, out: Mat4 = new Float32Array(16)): Mat4 {
  const a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3];
  const a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
  const a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11];
  const a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];
  const b00 = b[0], b01 = b[1], b02 = b[2], b03 = b[3];
  const b10 = b[4], b11 = b[5], b12 = b[6], b13 = b[7];
  const b20 = b[8], b21 = b[9], b22 = b[10], b23 = b[11];
  const b30 = b[12], b31 = b[13], b32 = b[14], b33 = b[15];
  out[0] = b00 * a00 + b01 * a10 + b02 * a20 + b03 * a30;
  out[1] = b00 * a01 + b01 * a11 + b02 * a21 + b03 * a31;
  out[2] = b00 * a02 + b01 * a12 + b02 * a22 + b03 * a32;
  out[3] = b00 * a03 + b01 * a13 + b02 * a23 + b03 * a33;
  out[4] = b10 * a00 + b11 * a10 + b12 * a20 + b13 * a30;
  out[5] = b10 * a01 + b11 * a11 + b12 * a21 + b13 * a31;
  out[6] = b10 * a02 + b11 * a12 + b12 * a22 + b13 * a32;
  out[7] = b10 * a03 + b11 * a13 + b12 * a23 + b13 * a33;
  out[8] = b20 * a00 + b21 * a10 + b22 * a20 + b23 * a30;
  out[9] = b20 * a01 + b21 * a11 + b22 * a21 + b23 * a31;
  out[10] = b20 * a02 + b21 * a12 + b22 * a22 + b23 * a32;
  out[11] = b20 * a03 + b21 * a13 + b22 * a23 + b23 * a33;
  out[12] = b30 * a00 + b31 * a10 + b32 * a20 + b33 * a30;
  out[13] = b30 * a01 + b31 * a11 + b32 * a21 + b33 * a31;
  out[14] = b30 * a02 + b31 * a12 + b32 * a22 + b33 * a32;
  out[15] = b30 * a03 + b31 * a13 + b32 * a23 + b33 * a33;
  return out;
}

/**
 * 透视投影矩阵。fovY 为垂直视场角（弧度），aspect = 宽/高。
 * 深度范围遵循 WebGL：[-1, 1]；相机看向 -Z。
 */
export function perspective(fovY: number, aspect: number, near: number, far: number, out: Mat4 = new Float32Array(16)): Mat4 {
  const f = 1 / Math.tan(fovY / 2);
  const nf = 1 / (near - far);
  out[0] = f / aspect;
  out[1] = 0;
  out[2] = 0;
  out[3] = 0;
  out[4] = 0;
  out[5] = f;
  out[6] = 0;
  out[7] = 0;
  out[8] = 0;
  out[9] = 0;
  out[10] = (far + near) * nf;
  out[11] = -1;
  out[12] = 0;
  out[13] = 0;
  out[14] = 2 * far * near * nf;
  out[15] = 0;
  return out;
}

/**
 * 正交投影矩阵（l/r/b/t 为左右上下裁剪面，n/f 为近远裁剪面）。
 * 深度范围遵循 WebGL：[-1, 1]；相机看向 -Z。
 */
export function ortho(
  l: number,
  r: number,
  b: number,
  t: number,
  n: number,
  f: number,
  out: Mat4 = new Float32Array(16),
): Mat4 {
  const lr = 1 / (l - r);
  const bt = 1 / (b - t);
  const nf = 1 / (n - f);
  out[0] = -2 * lr;
  out[1] = 0;
  out[2] = 0;
  out[3] = 0;
  out[4] = 0;
  out[5] = -2 * bt;
  out[6] = 0;
  out[7] = 0;
  out[8] = 0;
  out[9] = 0;
  out[10] = 2 * nf;
  out[11] = 0;
  out[12] = (l + r) * lr;
  out[13] = (t + b) * bt;
  out[14] = (n + f) * nf;
  out[15] = 1;
  return out;
}

/**
 * 视图矩阵：eye 处看向 center，up 为世界空间上向量提示。
 * up 与视线平行时依次尝试备用上向量，避免退化出零向量。
 */
export function lookAt(eye: Vec3, center: Vec3, up: Vec3, out: Mat4 = new Float32Array(16)): Mat4 {
  let zx = eye[0] - center[0];
  let zy = eye[1] - center[1];
  let zz = eye[2] - center[2];
  const zlen = Math.hypot(zx, zy, zz);
  if (zlen < 1e-8) return identity(out); // eye 与 center 重合，视图退化
  zx /= zlen;
  zy /= zlen;
  zz /= zlen;

  // x = up × z（归一化）；退化时依次换用备用上向量
  let xx = 0;
  let xy = 0;
  let xz = 0;
  const candidates: readonly Vec3[] = [up, [0, 1, 0], [0, 0, 1], [1, 0, 0]];
  for (const cand of candidates) {
    const cx = cand[1] * zz - cand[2] * zy;
    const cy = cand[2] * zx - cand[0] * zz;
    const cz = cand[0] * zy - cand[1] * zx;
    const clen = Math.hypot(cx, cy, cz);
    if (clen > 1e-8) {
      xx = cx / clen;
      xy = cy / clen;
      xz = cz / clen;
      break;
    }
  }

  // y = z × x
  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;

  out[0] = xx;
  out[1] = yx;
  out[2] = zx;
  out[3] = 0;
  out[4] = xy;
  out[5] = yy;
  out[6] = zy;
  out[7] = 0;
  out[8] = xz;
  out[9] = yz;
  out[10] = zz;
  out[11] = 0;
  out[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
  out[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
  out[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
  out[15] = 1;
  return out;
}

/** out = m · T(x, y, z)（在 m 之后追加平移）。out 可与 m 为同一数组。 */
export function translate(m: Mat4, x: number, y: number, z: number, out: Mat4 = new Float32Array(16)): Mat4 {
  if (out !== m) {
    for (let i = 0; i < 12; i++) out[i] = m[i];
  }
  out[12] = m[0] * x + m[4] * y + m[8] * z + m[12];
  out[13] = m[1] * x + m[5] * y + m[9] * z + m[13];
  out[14] = m[2] * x + m[6] * y + m[10] * z + m[14];
  out[15] = m[3] * x + m[7] * y + m[11] * z + m[15];
  return out;
}

/** out = m · Rx(rad)（绕 X 轴旋转）。out 可与 m 为同一数组。 */
export function rotateX(m: Mat4, rad: number, out: Mat4 = new Float32Array(16)): Mat4 {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  if (out !== m) {
    out[0] = m[0]; out[1] = m[1]; out[2] = m[2]; out[3] = m[3];
    out[12] = m[12]; out[13] = m[13]; out[14] = m[14]; out[15] = m[15];
  }
  const m4 = m[4], m5 = m[5], m6 = m[6], m7 = m[7];
  const m8 = m[8], m9 = m[9], m10 = m[10], m11 = m[11];
  out[4] = m4 * c + m8 * s;
  out[5] = m5 * c + m9 * s;
  out[6] = m6 * c + m10 * s;
  out[7] = m7 * c + m11 * s;
  out[8] = m8 * c - m4 * s;
  out[9] = m9 * c - m5 * s;
  out[10] = m10 * c - m6 * s;
  out[11] = m11 * c - m7 * s;
  return out;
}

/** out = m · Ry(rad)（绕 Y 轴旋转）。out 可与 m 为同一数组。 */
export function rotateY(m: Mat4, rad: number, out: Mat4 = new Float32Array(16)): Mat4 {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  if (out !== m) {
    out[4] = m[4]; out[5] = m[5]; out[6] = m[6]; out[7] = m[7];
    out[12] = m[12]; out[13] = m[13]; out[14] = m[14]; out[15] = m[15];
  }
  const m0 = m[0], m1 = m[1], m2 = m[2], m3 = m[3];
  const m8 = m[8], m9 = m[9], m10 = m[10], m11 = m[11];
  out[0] = m0 * c - m8 * s;
  out[1] = m1 * c - m9 * s;
  out[2] = m2 * c - m10 * s;
  out[3] = m3 * c - m11 * s;
  out[8] = m8 * c + m0 * s;
  out[9] = m9 * c + m1 * s;
  out[10] = m10 * c + m2 * s;
  out[11] = m11 * c + m3 * s;
  return out;
}

/** out = m · Rz(rad)（绕 Z 轴旋转）。out 可与 m 为同一数组。 */
export function rotateZ(m: Mat4, rad: number, out: Mat4 = new Float32Array(16)): Mat4 {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  if (out !== m) {
    out[8] = m[8]; out[9] = m[9]; out[10] = m[10]; out[11] = m[11];
    out[12] = m[12]; out[13] = m[13]; out[14] = m[14]; out[15] = m[15];
  }
  const m0 = m[0], m1 = m[1], m2 = m[2], m3 = m[3];
  const m4 = m[4], m5 = m[5], m6 = m[6], m7 = m[7];
  out[0] = m0 * c - m4 * s;
  out[1] = m1 * c - m5 * s;
  out[2] = m2 * c - m6 * s;
  out[3] = m3 * c - m7 * s;
  out[4] = m4 * c + m0 * s;
  out[5] = m5 * c + m1 * s;
  out[6] = m6 * c + m2 * s;
  out[7] = m7 * c + m3 * s;
  return out;
}

/** out = m · S(x, y, z)（在 m 之后追加缩放）。out 可与 m 为同一数组。 */
export function scale(m: Mat4, x: number, y: number, z: number, out: Mat4 = new Float32Array(16)): Mat4 {
  out[0] = m[0] * x;
  out[1] = m[1] * x;
  out[2] = m[2] * x;
  out[3] = m[3] * x;
  out[4] = m[4] * y;
  out[5] = m[5] * y;
  out[6] = m[6] * y;
  out[7] = m[7] * y;
  out[8] = m[8] * z;
  out[9] = m[9] * z;
  out[10] = m[10] * z;
  out[11] = m[11] * z;
  out[12] = m[12];
  out[13] = m[13];
  out[14] = m[14];
  out[15] = m[15];
  return out;
}

/**
 * 4x4 逆矩阵（伴随法）。奇异矩阵（行列式为 0 或非有限）返回 null，不修改 out 语义之外的保证。
 * out 可与 m 为同一数组（先算完 16 个余子式再写入）。
 */
export function invert(m: Mat4, out: Mat4 = new Float32Array(16)): Mat4 | null {
  const a = (r: number, c: number): number => m[c * 4 + r];
  const set = (r: number, c: number, v: number): void => {
    out[c * 4 + r] = v;
  };
  // 3x3 子式（删去 row 行、col 列）
  const minor3 = (r0: number, r1: number, r2: number, c0: number, c1: number, c2: number): number =>
    a(r0, c0) * (a(r1, c1) * a(r2, c2) - a(r1, c2) * a(r2, c1)) -
    a(r0, c1) * (a(r1, c0) * a(r2, c2) - a(r1, c2) * a(r2, c0)) +
    a(r0, c2) * (a(r1, c0) * a(r2, c1) - a(r1, c1) * a(r2, c0));

  const c00 = minor3(1, 2, 3, 1, 2, 3);
  const c01 = -minor3(1, 2, 3, 0, 2, 3);
  const c02 = minor3(1, 2, 3, 0, 1, 3);
  const c03 = -minor3(1, 2, 3, 0, 1, 2);
  const det = a(0, 0) * c00 + a(0, 1) * c01 + a(0, 2) * c02 + a(0, 3) * c03;
  if (det === 0 || !Number.isFinite(det)) return null;
  const invDet = 1 / det;

  const c10 = -minor3(0, 2, 3, 1, 2, 3);
  const c11 = minor3(0, 2, 3, 0, 2, 3);
  const c12 = -minor3(0, 2, 3, 0, 1, 3);
  const c13 = minor3(0, 2, 3, 0, 1, 2);
  const c20 = minor3(0, 1, 3, 1, 2, 3);
  const c21 = -minor3(0, 1, 3, 0, 2, 3);
  const c22 = minor3(0, 1, 3, 0, 1, 3);
  const c23 = -minor3(0, 1, 3, 0, 1, 2);
  const c30 = -minor3(0, 1, 2, 1, 2, 3);
  const c31 = minor3(0, 1, 2, 0, 2, 3);
  const c32 = -minor3(0, 1, 2, 0, 1, 3);
  const c33 = minor3(0, 1, 2, 0, 1, 2);

  // inv[r][c] = cofactor[c][r] / det
  set(0, 0, c00 * invDet); set(0, 1, c10 * invDet); set(0, 2, c20 * invDet); set(0, 3, c30 * invDet);
  set(1, 0, c01 * invDet); set(1, 1, c11 * invDet); set(1, 2, c21 * invDet); set(1, 3, c31 * invDet);
  set(2, 0, c02 * invDet); set(2, 1, c12 * invDet); set(2, 2, c22 * invDet); set(2, 3, c32 * invDet);
  set(3, 0, c03 * invDet); set(3, 1, c13 * invDet); set(3, 2, c23 * invDet); set(3, 3, c33 * invDet);
  return out;
}

/** 变换点（w=1，带透视除法；w 为 0 时按 1 处理）。 */
export function transformPoint(m: Mat4, p: Vec3): Vec3 {
  const x = p[0];
  const y = p[1];
  const z = p[2];
  const w = m[3] * x + m[7] * y + m[11] * z + m[15] || 1;
  return [
    (m[0] * x + m[4] * y + m[8] * z + m[12]) / w,
    (m[1] * x + m[5] * y + m[9] * z + m[13]) / w,
    (m[2] * x + m[6] * y + m[10] * z + m[14]) / w,
  ];
}
