#!/usr/bin/env bun
/**
 * scripts/perf-budget.ts —— 产物体积预算门禁。
 * 读取 budgets.json，校验 apps/*/dist 产物体积；回归超阈值退出非零。
 */
import { readdirSync, statSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dir, '..');

interface Budgets {
  editorTotalJsKb: number;
  editorFirstScreenJsKb: number;
  playerTotalJsKb: number;
  exportHostTotalJsKb: number;
}

const budgets = JSON.parse(readFileSync(join(ROOT, 'budgets.json'), 'utf8')) as Budgets;

function dirSizeKb(dir: string, filter?: (f: string) => boolean): number {
  let total = 0;
  const walk = (d: string): void => {
    if (!existsSync(d)) return;
    for (const entry of readdirSync(d)) {
      const full = join(d, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (!filter || filter(entry)) total += statSync(full).size / 1024;
    }
  };
  walk(dir);
  return Math.round(total);
}

const failures: string[] = [];
function check(label: string, actual: number, budget: number): void {
  const mark = actual <= budget ? '✓' : '✗';
  console.log(`${mark} ${label}: ${actual} KB / 预算 ${budget} KB`);
  if (actual > budget) failures.push(`${label} 超出预算 ${Math.round(actual - budget)} KB`);
}

const editorDist = join(ROOT, 'apps/editor/dist');
check('editor 全部 JS', dirSizeKb(editorDist, (f) => f.endsWith('.js')), budgets.editorTotalJsKb);
// 首屏 = 入口 chunk（index-*.js，排除懒加载模块 chunk）
check(
  'editor 首屏 JS（入口 chunk）',
  dirSizeKb(editorDist, (f) => f.endsWith('.js') && f.startsWith('index-')),
  budgets.editorFirstScreenJsKb,
);
check('player 全部 JS', dirSizeKb(join(ROOT, 'apps/player/dist'), (f) => f.endsWith('.js')), budgets.playerTotalJsKb);
check('export-host 全部 JS', dirSizeKb(join(ROOT, 'apps/export-host/dist'), (f) => f.endsWith('.js')), budgets.exportHostTotalJsKb);

if (failures.length > 0) {
  console.error('✗ 性能预算超限：');
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('✓ 体积预算全部达标');
