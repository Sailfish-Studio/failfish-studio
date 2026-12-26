#!/usr/bin/env bun
/**
 * tools/scaffold-packages.ts
 * 生成/刷新 monorepo 各工作区包骨架（package.json、tsconfig、最小可构建入口）。
 * 幂等：已存在的文件不会被覆盖，只有缺失才写入占位。
 */
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dir, '..');

const V = { react: '19.3.1', reactDom: '19.3.1', zustand: '5.1.1' };
const ws = () => 'workspace:*';
const pkg = (n: string) => `@failfish-studio/${n}`;

interface Spec {
  dir: string;
  layer: string;
  deps: Record<string, string>;
  scripts?: Record<string, string>;
  app?: boolean;
  tailwind?: boolean;
}

const SPECS: Spec[] = [
  { dir: 'packages/core', layer: 'core', deps: {} },
  { dir: 'packages/engine', layer: 'engine', deps: { [pkg('core')]: ws() } },
  {
    dir: 'packages/editor',
    layer: 'editor',
    deps: { [pkg('core')]: ws(), [pkg('engine')]: ws(), zustand: V.zustand },
  },
  {
    dir: 'packages/ui',
    layer: 'ui',
    deps: {
      [pkg('core')]: ws(),
      [pkg('editor')]: ws(),
      react: V.react,
      'react-dom': V.reactDom,
    },
  },
  { dir: 'packages/lib-2d-essentials', layer: 'library', deps: { [pkg('core')]: ws() } },
  { dir: 'packages/lib-math', layer: 'library', deps: { [pkg('core')]: ws() } },
  {
    dir: 'packages/module-3d',
    layer: 'module',
    deps: { [pkg('core')]: ws(), [pkg('engine')]: ws() },
  },
  {
    dir: 'packages/module-shaders',
    layer: 'module',
    deps: { [pkg('core')]: ws(), [pkg('engine')]: ws() },
  },
  {
    dir: 'packages/module-animation',
    layer: 'module',
    deps: { [pkg('core')]: ws(), [pkg('engine')]: ws() },
  },
  { dir: 'packages/packager', layer: 'packager', deps: { [pkg('core')]: ws() } },
  {
    dir: 'packages/plugin-api',
    layer: 'plugin-api',
    deps: { [pkg('core')]: ws(), [pkg('engine')]: ws(), [pkg('editor')]: ws() },
  },
  {
    dir: 'apps/editor',
    layer: 'app',
    tailwind: true,
    deps: {
      [pkg('core')]: ws(),
      [pkg('engine')]: ws(),
      [pkg('editor')]: ws(),
      [pkg('ui')]: ws(),
      [pkg('plugin-api')]: ws(),
      [pkg('packager')]: ws(),
      [pkg('lib-2d-essentials')]: ws(),
      [pkg('lib-math')]: ws(),
      react: V.react,
      'react-dom': V.reactDom,
      zustand: V.zustand,
    },
    scripts: { dev: 'vite', build: 'vite build', preview: 'vite preview' },
    app: true,
  },
  {
    dir: 'apps/player',
    layer: 'app',
    deps: {
      [pkg('core')]: ws(),
      [pkg('engine')]: ws(),
      [pkg('packager')]: ws(),
      [pkg('lib-2d-essentials')]: ws(),
      [pkg('lib-math')]: ws(),
      react: V.react,
      'react-dom': V.reactDom,
    },
    scripts: { dev: 'vite', build: 'vite build', preview: 'vite preview' },
    app: true,
  },
  {
    dir: 'apps/export-host',
    layer: 'app',
    deps: { [pkg('core')]: ws(), [pkg('engine')]: ws(), [pkg('packager')]: ws() },
    scripts: { dev: 'vite', build: 'vite build', preview: 'vite preview' },
    app: true,
  },
  {
    dir: 'plugins/example-plugin',
    layer: 'plugin',
    deps: { [pkg('plugin-api')]: ws() },
  },
];

function writeIf(path: string, content: string): boolean {
  if (existsSync(path)) return false;
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, content, 'utf8');
  return true;
}

function appPlaceholder(spec: Spec): void {
  const dir = join(ROOT, spec.dir);
  writeIf(
    join(dir, 'index.html'),
    `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
    <title>failfish-studio</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
`,
  );
  writeIf(
    join(dir, 'src', 'main.tsx'),
    `import { createRoot } from 'react-dom/client';

function App(): React.JSX.Element {
  return <div>failfish-studio app placeholder (${spec.dir}）</div>;
}

createRoot(document.getElementById('root')!).render(<App />);
`,
  );
  if (spec.tailwind) {
    writeIf(
      join(dir, 'src', 'styles.css'),
      `@import 'tailwindcss';
@source '../../../../packages/ui/src';
`,
    );
  }
  writeIf(
    join(dir, 'vite.config.ts'),
    `import { createViteConfig } from '../../vite.shared';

export default createViteConfig({ tailwind: ${spec.tailwind ? 'true' : 'false'}, baseDir: import.meta.dir });
`,
  );
}

let created = 0;
for (const spec of SPECS) {
  const dir = join(ROOT, spec.dir);
  mkdirSync(dir, { recursive: true });
  const pkgJson = {
    name: spec.dir.startsWith('apps/') ? pkg(`app-${spec.dir.split('/').pop()!}`) : pkg(spec.dir.split('/').pop()!),
    version: '0.1.0',
    private: true,
    type: 'module',
    ffLayer: spec.layer,
    exports: { '.': './src/index.ts' },
    types: './src/index.ts',
    main: './src/index.ts',
    ...(spec.scripts ? { scripts: spec.scripts } : {}),
    dependencies: spec.deps,
  };
  if (writeIf(join(dir, 'package.json'), JSON.stringify(pkgJson, null, 2) + '\n')) created++;
  const tsconfig = spec.app
    ? `{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "types": ["vite/client"] },
  "include": ["src", "vite.config.ts"]
}
`
    : `{
  "extends": "../../tsconfig.base.json",
  "include": ["src"]
}
`;
  if (writeIf(join(dir, 'tsconfig.json'), tsconfig)) created++;
  if (writeIf(join(dir, 'src', 'index.ts'), 'export {};\n')) created++;
  if (spec.app) appPlaceholder(spec);
}

console.log(`scaffold: ${created} 个文件写入（已存在跳过）`);
void readFileSync;
