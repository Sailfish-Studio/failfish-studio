import { defineConfig } from '@playwright/test';

/**
 * Playwright 端到端配置（编辑器冒烟）。
 *
 * - webServer：`vite preview` 承载 apps/editor 的生产构建产物（CI 先 `bun run build`）。
 *   本地已起过 dev/preview 服务时直接复用（reuseExistingServer）。
 * - 测试目录：apps/editor/e2e（属 app 层，依赖图校验不扫描 test 目录）。
 * - 只跑 Chromium：编辑器冒烟所需的最小浏览器矩阵。
 */
export default defineConfig({
  testDir: 'apps/editor/e2e',
  timeout: 60_000,
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: 'http://localhost:4173',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'bun run --cwd apps/editor preview --port 4173 --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
  projects: [
    {
      name: 'chromium',
      use: { browserName: 'chromium' },
    },
  ],
});
