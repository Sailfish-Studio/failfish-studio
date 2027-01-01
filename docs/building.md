# 构建与发布

## 环境

- **Bun 1.5.0**（workspaces monorepo；packageManager 已锁定）。Node 仅作为 Vite/Vitest/Playwright 的宿主（`bun run` 调起），包管理与脚本统一走 Bun。
- 版本基线（统一对齐、精确锁定、不留降级路径）：React 19.3.1 · TypeScript 7.1.2（Go 原生 tsc）· Vite 8.4.6（Rolldown）· Bun 1.5.0 · Zustand 5.1.1 · Tailwind CSS 4.3.5。

## 命令全表

| 命令 | 内容 |
|---|---|
| `bun install` | 安装依赖（workspace 链接） |
| `bun run dev:editor` | 编辑器开发服务器（apps/editor，Vite） |
| `bun run dev:player` | 独立播放器开发服务器 |
| `bun run check:deps` | 依赖图校验：分层规则 + 跨层违规 + 子路径直连 + 循环依赖（`scripts/check-dependency-graph.ts`，失败禁止合并） |
| `bun run typecheck` | `tsc -p tsconfig.json --noEmit`（TypeScript 7 原生编译器；根 tsconfig 覆盖 packages/apps/plugins 的 src、e2e 与根配置） |
| `bun run build` | 依次构建 apps/editor、apps/player、apps/export-host（Vite 8 / Rolldown） |
| `bun run test` | Vitest（node 环境；include `packages/*/test/**/*.spec.ts` 等） |
| `bun scripts/perf-budget.ts` | 产物体积预算门禁（读 `budgets.json`，gz 前体积） |
| `bun run ci` | check:deps → typecheck → build → test（CI gate job 同款） |
| `bunx playwright test` | 编辑器 E2E 冒烟（根 `playwright.config.ts`；webServer 起 apps/editor 的 `vite preview`，需先 build） |
| `bun run scaffold` | 包脚手架（tools/scaffold-packages.ts） |

## 版本基线表

| 依赖 | 版本 |
|---|---|
| Bun | 1.5.0 |
| TypeScript | 7.1.2 |
| Vite | 8.4.6 |
| React | 19.3.1 |
| Zustand | 5.1.1 |
| Tailwind CSS | 4.3.5 |
| Vitest | 5.1.2 |
| Playwright | 1.66.1 |

## monorepo 结构

| 层 | 包 | 职责 |
|---|---|---|
| core | `@failfish-studio/core` | VM、积木执行、工程模型、资源包、事件总线、统一注册表、云变量客户端 |
| engine | `@failfish-studio/engine` | 渲染、摄像机、音频、输入、场景运行时、WASM 桥 |
| editor | `@failfish-studio/editor` | 状态、命令、历史、项目管理、模块来源加载、运行时组装、MCP |
| ui | `@failfish-studio/ui` | 设计系统、动效原语、组件库、积木视觉 |
| library | lib-2d-essentials / lib-math / lib-physics / lib-synth | 积木类类库（可装卸） |
| module | module-3d / module-shaders / module-animation | 可选模块（懒加载，失败隔离） |
| packager | `@failfish-studio/packager` | 资源包构建、HTML/桌面/移动导出、runtime-boot |
| plugin-api | `@failfish-studio/plugin-api` | 插件作者唯一公开入口 |
| app | app-editor / app-player / app-export-host | 组装与启动 |
| plugin | example-plugin | 插件示例（默认不启用） |

依赖方向只允许上层 → 下层、包间只允许根入口 import（详见 [architecture.md](architecture.md) 与 AGENTS.md）。

## 贡献规则（AGENTS.md 摘要）

1. **分层与依赖方向是最高优先级约束**（CI 强制 `check:deps`）：core 不 import engine/editor/ui；engine 不 import editor/ui；ui 不 import engine；插件只可依赖 plugin-api。
2. 新增/重写文件只允许 `.ts` / `.tsx`（构建脚本与配置同样）；全仓 strict + `verbatimModuleSyntax`（纯类型导入必须 `import type`）；标识符用英文、用户文案与文档用中文；禁止 `any`（逃生用 `unknown` + 收窄）。
3. **注册表优先**：面板、命令、菜单、工具栏、设置、积木分类、积木类、节点类型、摄像机类型、导出器、资源类型全部走 ModuleRegistry contribution；新增功能不改核心、不改壳。
4. **失败隔离**：可选模块加载失败只影响自身，绝不冒泡到编辑器壳。
5. **安全与网络边界**：默认不发起任何网络请求（唯一例外云变量服务器与用户自填地址）；不内置白名单。
6. **AI 边界**：编辑器核心零 AI（无 AI 功能/SDK/端点）；AI 只能走插件或 MCP（MCP 默认关闭）。
7. **动效要求**：动画可中断可降级、尊重 `prefers-reduced-motion`；键盘可达、焦点可见、对比度达标；触屏目标 ≥ 44×44px。

## 发布流程

1. **bump 版本**：`packages/*/package.json` 与 `apps/*/package.json` 的 `version` 同步升版（当前基线 0.1.0）。
2. **跑 CI 同款门禁**：`bun run ci`（依赖图 → tsc → build → Vitest）+ `bun scripts/perf-budget.ts` + `bunx playwright test`（e2e job 同款）。全部绿才可发版。
3. **产物**：`bun run build` 的三个 dist（editor / player / export-host）即发布物——纯静态部署到任意服务器/CDN（见 [self-hosting.md](self-hosting.md)）；导出给最终用户的作品走 HTML/桌面/移动三条导出路径（[export.md](export.md)）。
4. GitHub Actions（`.github/workflows/ci.yml`）在 push main / PR 时跑 gate 与 e2e 两个 job。

## CI 概览

```yaml
jobs:
  gate:   checkout → setup-bun → bun install --frozen-lockfile → check:deps
          → typecheck → build → test（含类库装载冒烟）→ perf-budget
  e2e:    checkout → setup-bun → install → playwright install --with-deps chromium
          → typecheck → build → bunx playwright test（preview dist）
  # Rust/WASM 阶段（第二阶段）后追加：wasm 构建门禁 jobs.wasm
```

## fork 仓库关系

TurboWarp 的 8 个分叉仓库（scratch-vm/gui/render/blocks/paint/audio/storage、packager）是**迁移基线与语义参考**（积木执行语义、云变量协议等），位于 monorepo 之外（`../forks/<name>`），其代码**不会被 monorepo 直接引用**；分叉后以 failfish-Studio 组织仓库为唯一上游。详见 [forks-migration.md](forks-migration.md)。

## 已知差异（如实记录）

无（本文档与 `package.json` scripts、CI workflow、budgets.json 当前实现一致）。
