# failfish-studio 构建守则（对所有子代理与后续贡献者生效）

本仓库是「以积木为脚本的创意编程工具」的唯一产品源（monorepo）。上游基线为 TurboWarp 分叉（见 `forks-migration-report`），本仓库为全量 TS/TSX 重写。

## 分层与依赖方向（最高优先级约束，CI 强制）

只允许上层依赖下层，禁止反向、跨层与子路径直连：

| 层 | ffLayer | 允许依赖的内部包 |
|---|---|---|
| core | `core` | （无） |
| engine | `engine` | core |
| editor | `editor` | core, engine |
| ui | `ui` | core, editor（**禁止 engine**） |
| 类库 lib-* | `library` | core |
| 可选模块 module-* | `module` | core, engine, ui（模块自带 .tsx 面板，统一走设计系统） |
| packager | `packager` | core, engine, 类库 lib-2d-essentials / lib-math / lib-physics / lib-synth, 可选模块 module-3d / module-shaders / module-animation（导出运行时引导 runtime-boot：HTML 导出与桌面/移动宿主共用） |
| plugin-api | `plugin-api` | core, engine, editor |
| apps/* | `app` | 任意内部包（仅根入口） |
| plugins/* | `plugin` | 仅 plugin-api |

硬规则：
- 包间只允许 `import '@failfish-studio/<name>'` 根入口，禁止任何子路径 import。
- `bun run check:deps`（scripts/check-dependency-graph.ts）做层级校验 + 循环依赖检测，失败禁止合并。
- core 不得 import engine/editor/ui；engine 不得 import editor/ui；ui 不得 import engine。

## 语言与风格

- 新增/重写文件只允许 `.ts` / `.tsx`，**禁止 .js/.jsx**（构建脚本、配置、工具脚本同样）。
- 全仓 strict + verbatimModuleSyntax：纯类型导入必须 `import type`。
- 标识符、API 命名用英文；面向用户的文案与文档用中文。
- 禁止 `any`（确需逃生用 `unknown` + 收窄）。

## 注册表优先

面板、命令、菜单项、工具栏、设置项、积木分类、积木类、节点类型、摄像机类型、导出目标、资源类型——全部通过 core 的 ModuleRegistry contribution 挂载。新增功能优先做成注册项，不改核心代码、不改壳。

## 失败隔离

可选模块（module-*、plugins/*）加载失败、抛错、崩溃只影响自身：加载器必须 try/catch 并把错误上报为模块状态，绝不让异常冒泡到编辑器壳。核心不因可选模块缺失而报错。

## 安全与网络边界

- 默认不发起任何网络请求；唯一例外：云变量服务器（用户可配置，默认 wss://clouddata.turbowarp.org）与用户自行填写的远程扩展/插件/类库地址。
- 不内置任何白名单、不自动联网拉取任何列表。
- 扩展/插件/类库来自用户自行提供，只做结构校验与错误隔离，不承诺沙箱级安全。

## AI 边界

编辑器核心零 AI：不内置任何 AI 功能、AI SDK、AI 服务端点。AI 只能走插件或 MCP（MCP 默认关闭、需用户显式启用）。未启用/未安装时界面不出现任何 AI 入口或占位。

## 版本基线（统一对齐，不留降级路径）

React 19.3.1 · TypeScript 7.1.2（Go 原生 tsc）· Vite 8.4.6 · Bun 1.5.0 · Zustand 5.1.1 · Tailwind CSS 4.3.5。所有依赖精确锁定版本。

## 动效要求

所有动画可中断、可降级，尊重 `prefers-reduced-motion`；键盘可达、焦点可见、对比度达标。触屏目标不小于 44×44px。
