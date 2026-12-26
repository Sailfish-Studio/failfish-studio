/**
 * 独立播放器：vite lib 模式（React-free，体积优先）。
 * 构建产物 dist/ff-player.js（IIFE）——单文件 HTML 导出内嵌的就是它。
 * 入口 main.ts 同步导出 boot（IIFE 构建以 var FailfishPlayer 暴露 { boot }）。
 */
import type { UserConfig } from 'vite';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createViteConfig } from '../../vite.shared';

// baseDir 用 fileURLToPath 而非 Bun 专有的 import.meta.dir：
// vite 以 Node 加载本文件，import.meta.dir 为 undefined 会让 createViteConfig 崩溃。
const baseDir = dirname(fileURLToPath(import.meta.url));

const config: UserConfig = createViteConfig({ baseDir });

config.build = {
  ...config.build,
  lib: {
    entry: 'src/main.ts',
    formats: ['iife'],
    name: 'FailfishPlayer',
  },
  rollupOptions: {
    output: {
      entryFileNames: 'ff-player.js',
    },
  },
};

export default config;
