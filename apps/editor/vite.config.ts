/// <reference types="bun" />
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createViteConfig } from '../../vite.shared';

/**
 * vite.config.ts 属 apps/editor 壳层。
 * baseDir 用 fileURLToPath 而非 Bun 专有的 import.meta.dir：
 * vite 以 Node 加载本文件，import.meta.dir 为 undefined 会让 createViteConfig 崩溃。
 *
 * HTML 导出需要把播放器运行时整段内嵌进产物：构建期读取 apps/player 的
 * dist/ff-player.js（root build 顺序保证 player 先于 editor 构建）注入为
 * __FF_PLAYER_BUNDLE__ 常量；缺失时以空串兜底（导出时给出可读提示）。
 */
const baseDir = dirname(fileURLToPath(import.meta.url));
const playerBundlePath = resolve(baseDir, '../player/dist/ff-player.js');
const playerBundle = existsSync(playerBundlePath)
  ? readFileSync(playerBundlePath, 'utf8')
  : '/* 播放器运行时未构建：先执行 bun run --cwd apps/player build */';

const config = createViteConfig({ tailwind: true, baseDir });
config.define = { ...config.define, __FF_PLAYER_BUNDLE__: JSON.stringify(playerBundle) };
export default config;
