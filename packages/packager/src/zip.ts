/**
 * 零依赖 ZIP 写入 / 读取（STORE 法）+ CRC32 + SHA-256。
 *
 * - buildZip：本地文件头 + 中央目录 + EOCD，方法固定 0（STORE，不压缩），
 *   文件名以 UTF-8 标志（bit 11）写出，浏览器 / Bun / Node 通用。
 * - readZip：只需解析 STORE 条目；遇到 DEFLATE 等压缩方法抛可读中文错误。
 *   中央目录为准取尺寸与偏移（兼容带数据描述符的 zip），逐条校验 CRC32。
 * - sha256Hex：crypto.subtle（Bun / 浏览器 / 现代 Node 通用），
 *   无 SubtleCrypto 时回退 node:crypto。
 */

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c >>> 0;
}

/** CRC32（IEEE 802.3 多项式，无初始/最终变换变体；返回无符号 32 位） */
export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ bytes[i]) & 0xff];
  }
  return (crc ^ 0xffffffff) >>> 0;
}

const LOCAL_FILE_SIGNATURE = 0x04034b50;
const CENTRAL_DIR_SIGNATURE = 0x02014b50;
const EOCD_SIGNATURE = 0x06054b50;
const METHOD_STORE = 0;
const FLAG_UTF8 = 0x0800;
const VERSION_NEEDED = 20; // 2.0：目录条目 + UTF-8 文件名
const EOCD_MIN_LENGTH = 22;

/** ZIP 条目输入（path：zip 内相对路径，使用 `/` 分隔） */
export interface ZipEntryInput {
  readonly path: string;
  readonly data: Uint8Array;
}

/** ZIP 条目读取结果 */
export interface ZipEntry {
  readonly path: string;
  readonly data: Uint8Array;
}

interface DosDateTime {
  readonly time: number;
  readonly date: number;
}

function dosDateTime(d: Date): DosDateTime {
  const year = Math.max(1980, d.getFullYear());
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

function concat(chunks: Uint8Array[], total: number): Uint8Array {
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

function validateEntryPath(path: string): void {
  if (path.length === 0) throw new Error('ZIP 条目路径不能为空');
  if (path.startsWith('/') || path.includes('\\')) {
    throw new Error(`ZIP 条目路径必须是 zip 内相对路径（使用 / 分隔）: ${path}`);
  }
}

/** 打包为 ZIP（STORE，不压缩）。条目顺序与输入一致。 */
export function buildZip(entries: readonly ZipEntryInput[]): Uint8Array {
  if (entries.length === 0) {
    // 空 zip：仅 EOCD
    const eocd = new Uint8Array(EOCD_MIN_LENGTH);
    const view = new DataView(eocd.buffer);
    view.setUint32(0, EOCD_SIGNATURE, true);
    return eocd;
  }
  const encoder = new TextEncoder();
  const { time, date } = dosDateTime(new Date());
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    validateEntryPath(entry.path);
    const name = encoder.encode(entry.path);
    const size = entry.data.length;
    const crc = crc32(entry.data);

    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, LOCAL_FILE_SIGNATURE, true);
    lv.setUint16(4, VERSION_NEEDED, true);
    lv.setUint16(6, FLAG_UTF8, true);
    lv.setUint16(8, METHOD_STORE, true);
    lv.setUint16(10, time, true);
    lv.setUint16(12, date, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true); // 压缩后尺寸
    lv.setUint32(22, size, true); // 原始尺寸
    lv.setUint16(26, name.length, true);
    lv.setUint16(28, 0, true); // extra 长度
    local.set(name, 30);
    localParts.push(local, entry.data);

    const central = new Uint8Array(46 + name.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, CENTRAL_DIR_SIGNATURE, true);
    cv.setUint16(4, VERSION_NEEDED, true); // 制作方版本
    cv.setUint16(6, VERSION_NEEDED, true); // 需要的版本
    cv.setUint16(8, FLAG_UTF8, true);
    cv.setUint16(10, METHOD_STORE, true);
    cv.setUint16(12, time, true);
    cv.setUint16(14, date, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, name.length, true);
    cv.setUint16(30, 0, true); // extra
    cv.setUint16(32, 0, true); // comment
    cv.setUint16(34, 0, true); // 起始磁盘号
    cv.setUint16(36, 0, true); // 内部属性
    cv.setUint32(38, 0, true); // 外部属性
    cv.setUint32(42, offset, true); // 本地文件头偏移
    central.set(name, 46);
    centralParts.push(central);

    offset += local.length + size;
  }

  const centralSize = centralParts.reduce((sum, c) => sum + c.length, 0);
  const centralOffset = offset;
  const eocd = new Uint8Array(EOCD_MIN_LENGTH);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, EOCD_SIGNATURE, true);
  ev.setUint16(4, 0, true); // 当前磁盘
  ev.setUint16(6, 0, true); // 中央目录起始磁盘
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, centralOffset, true);
  ev.setUint16(20, 0, true); // comment 长度

  return concat([...localParts, ...centralParts, eocd], offset + centralSize + EOCD_MIN_LENGTH);
}

/** 解析 ZIP（仅 STORE；压缩条目抛可读中文错误）。逐条校验 CRC32。 */
export function readZip(buf: Uint8Array): ZipEntry[] {
  if (buf.length < EOCD_MIN_LENGTH) throw new Error('ZIP 数据不完整（长度不足，找不到目录结束记录）');
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);

  // 1) 从尾部找 EOCD（最多回扫 64KB + 22B 注释区）
  let eocdAt = -1;
  const scanStart = Math.max(0, buf.length - EOCD_MIN_LENGTH - 0x10000);
  for (let i = buf.length - EOCD_MIN_LENGTH; i >= scanStart; i--) {
    if (view.getUint32(i, true) === EOCD_SIGNATURE) {
      eocdAt = i;
      break;
    }
  }
  if (eocdAt < 0) throw new Error('ZIP 数据不完整：未找到目录结束记录（EOCD）');
  if (view.getUint32(eocdAt + 16, true) === 0xffffffff || view.getUint16(eocdAt + 8, true) === 0xffff) {
    throw new Error('暂不支持 ZIP64 格式的模板/产物包');
  }
  const count = view.getUint16(eocdAt + 10, true);
  const centralOffset = view.getUint32(eocdAt + 16, true);

  // 2) 遍历中央目录
  const decoder = new TextDecoder();
  const out: ZipEntry[] = [];
  let pos = centralOffset;
  for (let i = 0; i < count; i++) {
    if (pos + 46 > buf.length || view.getUint32(pos, true) !== CENTRAL_DIR_SIGNATURE) {
      throw new Error('ZIP 中央目录损坏：条目签名不匹配');
    }
    const method = view.getUint16(pos + 10, true);
    const crc = view.getUint32(pos + 16, true);
    const size = view.getUint32(pos + 20, true);
    const nameLength = view.getUint16(pos + 28, true);
    const extraLength = view.getUint16(pos + 30, true);
    const commentLength = view.getUint16(pos + 32, true);
    const localOffset = view.getUint32(pos + 42, true);
    const nameEnd = pos + 46 + nameLength;
    if (nameEnd + extraLength + commentLength > buf.length) {
      throw new Error('ZIP 中央目录损坏：条目越界');
    }
    const path = decoder.decode(buf.subarray(pos + 46, nameEnd));
    if (method !== METHOD_STORE) {
      throw new Error(`ZIP 条目「${path}」使用压缩方法 ${method}（DEFLATE 等），当前仅支持 STORE（未压缩）条目`);
    }
    // 3) 定位本地文件头（以中央目录尺寸为准，兼容数据描述符）
    if (localOffset + 30 > buf.length || view.getUint32(localOffset, true) !== LOCAL_FILE_SIGNATURE) {
      throw new Error(`ZIP 条目「${path}」本地文件头损坏`);
    }
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    if (dataStart + size > buf.length) {
      throw new Error(`ZIP 条目「${path}」数据越界（声明 ${size} 字节）`);
    }
    const data = buf.slice(dataStart, dataStart + size);
    if (crc32(data) !== crc) {
      throw new Error(`ZIP 条目「${path}」CRC32 校验失败（数据损坏）`);
    }
    out.push({ path, data });
    pos = nameEnd + extraLength + commentLength;
  }
  return out;
}

// ---------- SHA-256 ----------

function toHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0');
  return out;
}

/** SHA-256（hex 小写）。crypto.subtle（Bun/浏览器/现代 Node 通用），无 SubtleCrypto 时回退 node:crypto。 */
export async function sha256Hex(data: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    const digest = await subtle.digest('SHA-256', data as unknown as BufferSource);
    return toHex(new Uint8Array(digest));
  }
  // 回退：仅在无 WebCrypto 的旧 Node 环境执行（浏览器构建不会走到这里）
  const spec = 'node:crypto';
  const { createHash } = await import(/* @vite-ignore */ spec);
  return createHash('sha256').update(data).digest('hex');
}

// ---------- 文本工具（zip 内路径/内容编码） ----------

export function encodeUtf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

export function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}
