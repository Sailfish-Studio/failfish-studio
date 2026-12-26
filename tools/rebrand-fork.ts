#!/usr/bin/env bun
/**
 * tools/rebrand-fork.ts <fork-dir>
 * 将 TurboWarp 分叉仓库迁移为 failfish-Studio 基线：
 * - 包标识/仓库链接改为 @failfish-studio/*
 * - 品牌名与官方域名链接替换（云变量服务器 clouddata.turbowarp.org 保留）
 * - git remote：origin 改指 failfish-Studio，移除 TurboWarp 官方远程（不以官方为上游）
 * - 版权/许可证行不动；LICENSE/NOTICE 文件不动
 * 幂等：已替换内容不会二次匹配。
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';

const forkDir = process.argv[2];
if (!forkDir || !existsSync(join(forkDir, '.git'))) {
  console.error('用法: bun tools/rebrand-fork.ts <含 .git 的 fork 目录>');
  process.exit(1);
}
const name = basename(forkDir);
const PLACEHOLDER_SITE = 'https://failfish-studio.github.io';
const CLOUD_HOST = 'clouddata.turbowarp.org';

const git = (...args: string[]): string =>
  spawnSync('git', ['-C', forkDir, ...args], { encoding: 'utf8' }).stdout.trim();

let changedFiles = 0;
let changedLines = 0;

// ---------- 1. package.json 标识 ----------
const pkgPath = join(forkDir, 'package.json');
if (existsSync(pkgPath)) {
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as Record<string, unknown>;
  pkg['name'] = `@failfish-studio/${name}`;
  if (typeof pkg['repository'] === 'object' && pkg['repository'] !== null) {
    (pkg['repository'] as Record<string, string>)['url'] = `https://github.com/failfish-Studio/${name}.git`;
  }
  if (pkg['homepage']) pkg['homepage'] = `${PLACEHOLDER_SITE}/${name}`;
  if (pkg['bugs'] && typeof pkg['bugs'] === 'object') {
    (pkg['bugs'] as Record<string, string>)['url'] = `https://github.com/failfish-Studio/${name}/issues`;
  }
  writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
}

// ---------- 2. 跟踪文件文本替换 ----------
const skipFile = /(^|\/)(LICENSE[^/]*|NOTICE[^/]*|COPYING[^/]*|agpl[^/]*\.txt)$/i;
const skipLine = /(copyright|licen[cs]e|thomas weber|gnu lesser)/i;
// 顺序重要：域名先于品牌名，云变量主机单独保护
const replacements: Array<[RegExp, string]> = [
  [/https:\/\/github\.com\/TurboWarp\//g, 'https://github.com/failfish-Studio/'],
  [/https:\/\/api\.turbowarp\.org/g, `${PLACEHOLDER_SITE}/offline`],
  [/https:\/\/docs\.turbowarp\.org/g, `${PLACEHOLDER_SITE}/docs`],
  [/https:\/\/turbowarp\.org/g, PLACEHOLDER_SITE],
  [/wss:\/\/clouddata\.turbowarp\.org/g, `wss://${CLOUD_HOST}`],
  [/\bTurboWarp\b/g, 'failfish Studio'],
  [/\bTurbowarp\b/g, 'failfish Studio'],
  [/\bturbo-warp\b/g, 'failfish-studio'],
];

const files = git('ls-files').split('\n').filter(Boolean);
for (const rel of files) {
  const full = join(forkDir, rel);
  if (skipFile.test(rel)) continue;
  let st;
  try {
    st = statSync(full);
  } catch {
    continue;
  }
  if (!st.isFile() || st.size > 3_000_000) continue;
  let text: string;
  try {
    text = readFileSync(full, 'utf8');
  } catch {
    continue;
  }
  // 跳过明显的二进制（含 NUL）
  if (text.includes('\0')) continue;
  let out = text;
  let touched = 0;
  for (const [re, to] of replacements) out = out.replace(re, to);
  if (out !== text) {
    const before = text.split('\n');
    const after = out.split('\n');
    for (let i = 0; i < before.length && i < after.length; i++) {
      if (skipLine.test(before[i]!)) after[i] = before[i]!;
      else if (before[i] !== after[i]) changedLines++;
    }
    const finalText = after.join('\n');
    if (finalText !== text) {
      writeFileSync(full, finalText, 'utf8');
      changedFiles++;
    }
  }
}

// ---------- 3. git 远程 ----------
const remotes = git('remote').split('\n').filter(Boolean);
for (const r of remotes) {
  spawnSync('git', ['-C', forkDir, 'remote', 'remove', r]);
}
spawnSync('git', ['-C', forkDir, 'remote', 'add', 'origin', `https://github.com/failfish-Studio/${name}.git`]);
spawnSync('git', ['-C', forkDir, 'config', 'user.name', 'failfish-Studio']);
spawnSync('git', ['-C', forkDir, 'config', 'user.email', 'dev@failfish-studio.invalid']);
spawnSync('git', ['-C', forkDir, 'add', '-A']);
spawnSync('git', [
  '-C',
  forkDir,
  'commit',
  '-q',
  '-m',
  `rebrand: 迁移为 failfish-Studio 基线（包标识/品牌/远程；保留云变量服务器与上游版权许可）`,
]);

console.log(
  `${name}: ${changedFiles} 个文件替换（${changedLines} 行），origin → https://github.com/failfish-Studio/${name}.git，分支 ${git('branch', '--show-current')}，提交 ${git('rev-parse', '--short', 'HEAD')}`,
);
