/**
 * 导出宿主壳（最小静态 app）。
 */
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createViteConfig } from '../../vite.shared';

// baseDir 用 fileURLToPath 而非 Bun 专有的 import.meta.dir：
// vite 以 Node 加载本文件，import.meta.dir 为 undefined 会让 createViteConfig 崩溃。
const baseDir = dirname(fileURLToPath(import.meta.url));

export default createViteConfig({ tailwind: false, baseDir });
