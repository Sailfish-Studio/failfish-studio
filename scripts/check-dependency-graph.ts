/**
 * scripts/check-dependency-graph.ts
 * CI 门禁：层级依赖规则校验 + 跨层违规 + 子路径直连 + 循环依赖检测。
 * 见 AGENTS.md「分层与依赖方向」。
 */
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dir, '..');

const LAYER_ALLOWS: Record<string, string[]> = {
  core: [],
  engine: ['@failfish-studio/core'],
  editor: ['@failfish-studio/core', '@failfish-studio/engine'],
  ui: ['@failfish-studio/core', '@failfish-studio/editor'],
  library: ['@failfish-studio/core'],
  module: ['@failfish-studio/core', '@failfish-studio/engine', '@failfish-studio/ui'],
  // packager 承载导出运行时引导 runtime-boot（HTML 导出与桌面/移动宿主共用）：
  // 组装 engine + 内置类库，并按工程声明动态 import 内置可选模块。
  packager: [
    '@failfish-studio/core',
    '@failfish-studio/engine',
    '@failfish-studio/lib-2d-essentials',
    '@failfish-studio/lib-math',
    '@failfish-studio/lib-physics',
    '@failfish-studio/lib-synth',
    '@failfish-studio/module-3d',
    '@failfish-studio/module-shaders',
    '@failfish-studio/module-animation',
  ],
  'plugin-api': ['@failfish-studio/core', '@failfish-studio/engine', '@failfish-studio/editor'],
  app: ['@failfish-studio/*'],
  plugin: ['@failfish-studio/plugin-api'],
};

const WS_DIRS = ['packages', 'apps', 'plugins'];
const SCAN_EXTS = ['.ts', '.tsx'];
const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', 'coverage']);

interface Pkg {
  dir: string;
  name: string;
  layer: string;
  deps: Set<string>;
  files: string[];
}

function walk(dir: string, out: string[]): void {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else if (SCAN_EXTS.some((e) => entry.endsWith(e))) out.push(full);
  }
}

const rootPkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
  workspaces: string[];
  devDependencies?: Record<string, string>;
  dependencies?: Record<string, string>;
};
const rootExternals = new Set([
  ...Object.keys(rootPkg.dependencies ?? {}),
  ...Object.keys(rootPkg.devDependencies ?? {}),
]);

const pkgs: Pkg[] = [];
for (const ws of WS_DIRS) {
  const wsDir = join(ROOT, ws);
  if (!existsSync(wsDir)) continue;
  for (const entry of readdirSync(wsDir)) {
    const dir = join(wsDir, entry);
    const manifestPath = join(dir, 'package.json');
    if (!statSync(dir).isDirectory() || !existsSync(manifestPath)) continue;
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      name: string;
      ffLayer?: string;
      dependencies?: Record<string, string>;
    };
    const files: string[] = [];
    walk(join(dir, 'src'), files);
    // 包根的 vite.config.ts 等也纳入扫描
    for (const f of readdirSync(dir)) {
      if (SCAN_EXTS.some((e) => f.endsWith(e))) files.push(join(dir, f));
    }
    pkgs.push({
      dir,
      name: manifest.name,
      layer: manifest.ffLayer ?? 'unknown',
      deps: new Set(Object.keys(manifest.dependencies ?? {})),
      files,
    });
  }
}

const byName = new Map(pkgs.map((p) => [p.name, p]));
const errors: string[] = [];
const edges = new Map<string, Set<string>>();

for (const p of pkgs) {
  if (!(p.layer in LAYER_ALLOWS)) {
    errors.push(`${p.name}: 未知 ffLayer "${p.layer}"`);
  }
  for (const file of p.files) {
    const text = readFileSync(file, 'utf8');
    const rel = file.slice(ROOT.length + 1);
    const importRe =
      /\bfrom\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)|\bimport\s*['"]([^'"]+)['"]/g;
    let m: RegExpExecArray | null;
    while ((m = importRe.exec(text)) !== null) {
      const imp = m[1] ?? m[2] ?? m[3];
      if (!imp) continue;
      if (imp.startsWith('@failfish-studio/')) {
        const parts = imp.split('/');
        if (parts.length > 2) {
          errors.push(`${rel}: 禁止子路径 import "${imp}"（只允许包根入口）`);
          continue;
        }
        if (imp === p.name) continue;
        const target = byName.get(imp);
        if (!target) {
          errors.push(`${rel}: 未知内部包 "${imp}"`);
          continue;
        }
        const allowed = LAYER_ALLOWS[p.layer] ?? [];
        const ok = allowed.some((a) => (a.endsWith('/*') ? true : a === imp));
        if (!ok) {
          errors.push(`${rel}: 跨层违规 "${p.name}"(${p.layer}) → "${imp}"（允许：${allowed.join(', ') || '无'}）`);
        }
        if (!edges.has(p.name)) edges.set(p.name, new Set());
        edges.get(p.name)!.add(imp);
      } else if (!imp.startsWith('.') && !imp.startsWith('node:') && imp !== 'bun') {
        const scopeRoot = imp.startsWith('@') ? imp.split('/').slice(0, 2).join('/') : imp.split('/')[0]!;
        if (!p.deps.has(scopeRoot) && !rootExternals.has(scopeRoot)) {
          errors.push(`${rel}: 未声明的外部依赖 "${imp}"`);
        }
      }
    }
  }
}

// 循环依赖检测（DFS 三色标记）
const color = new Map<string, 1 | 2 | 3>();
const stack: string[] = [];
function dfs(node: string): string[] | null {
  color.set(node, 1);
  stack.push(node);
  for (const next of edges.get(node) ?? []) {
    const c = color.get(next) ?? 0;
    if (c === 1) {
      const cycleStart = stack.indexOf(next);
      return [...stack.slice(cycleStart), next];
    }
    if (c === 0) {
      const cycle = dfs(next);
      if (cycle) return cycle;
    }
  }
  stack.pop();
  color.set(node, 3);
  return null;
}
for (const p of byName.keys()) {
  if (!color.has(p)) {
    const cycle = dfs(p);
    if (cycle) {
      errors.push(`循环依赖：${cycle.join(' → ')}`);
    }
  }
}

let edgeCount = 0;
for (const s of edges.values()) edgeCount += s.size;

if (errors.length > 0) {
  console.error(`✗ 依赖图校验失败（${errors.length} 个问题）：`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log(`✓ 依赖图校验通过（${pkgs.length} 个包，${edgeCount} 条内部依赖边）`);
