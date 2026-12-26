import { defineConfig, type UserConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { join } from 'node:path';

export interface SharedViteOptions {
  /** 启用 Tailwind CSS 4 扫描（编辑器壳使用；player/export-host 默认不用） */
  tailwind?: boolean;
  /** 相对 monorepo 根的基准目录（默认为调用方目录） */
  baseDir?: string;
}

/**
 * 各 app 共用的 Vite 8（Rolldown）配置。
 * app 只补充自身特有项（如 build.rollupOptions、define），不再各自复制插件清单。
 */
export function createViteConfig(options: SharedViteOptions = {}): UserConfig {
  const { tailwind = false, baseDir = import.meta.dir } = options;
  const rootDir = baseDir.startsWith('/') ? baseDir : join(baseDir, '..');
  const config: UserConfig = {
    plugins: [react()],
    resolve: {
      // 工作区包直接消费源码（src/index.ts），无需构建产物
      dedupe: ['react', 'react-dom'],
    },
    build: {
      target: 'es2023',
      sourcemap: true,
    },
  };
  if (tailwind) config.plugins!.push(tailwindcss());
  void rootDir;
  return defineConfig(config);
}
