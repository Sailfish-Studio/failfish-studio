import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/test/**/*.spec.ts', 'apps/*/test/**/*.spec.ts', 'plugins/*/test/**/*.spec.ts'],
    environment: 'node',
    // 浏览器相关逻辑（OPFS/IndexedDB/canvas）在测试中 mock；纯逻辑直测
    testTimeout: 15_000,
  },
});
