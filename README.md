# failfish Studio

以积木为脚本的创意编程工具。面向两类用户：**学过 Scratch 的人**按积木直觉直接上手；**学过 Godot 的人**按工程 / 场景树 / 类库 / 导出模型直接对上，不需要学习第三套概念。

以 TurboWarp 运行时为基底**全量重写**（TypeScript/TSX，放弃 SB3 生态兼容），保留 Scratch 积木的视觉与拼接手感。自托管、静态部署、无后端、无账号系统；云变量继续使用 TurboWarp 云变量服务器（`wss://clouddata.turbowarp.org`，可配置）。

## 快速开始

```bash
bun install
bun run dev:editor   # 编辑器（Vite 8 + React 19）
bun run dev:player   # 独立播放器
```

门禁（CI 同款）：

```bash
bun run ci           # 依赖图校验 → tsc --noEmit → 构建 → 测试
bun run check:deps   # 分层依赖规则 + 循环依赖
bun run typecheck    # TypeScript 7.1（Go 原生编译器）
bun run build        # Vite 8.4 / Rolldown 构建全部 app
bun run test         # Vitest
bun scripts/perf-budget.ts  # 产物体积预算
```

## 架构（Bun workspaces monorepo）

| 层 | 包 | 职责 |
|---|---|---|
| core | `@failfish-studio/core` | VM、积木执行、工程模型、资源包格式、事件总线、统一模块注册表 |
| engine | `@failfish-studio/engine` | 渲染、摄像机、音频、输入、场景运行时、WASM 桥 |
| editor | `@failfish-studio/editor` | 状态、命令、历史栈、项目管理、模块来源加载、运行时组装、MCP |
| ui | `@failfish-studio/ui` | 设计系统、动效原语、组件库、积木视觉、虚拟化 |
| 类库 | `lib-2d-essentials` `lib-math` `lib-physics` `lib-synth` | 积木类类库（可装卸） |
| 可选模块 | `module-3d` `module-shaders` `module-animation` | 3D、材质/着色器、骨骼动画（懒加载，失败隔离） |
| packager | `@failfish-studio/packager` | 资源包构建、HTML/桌面/移动端导出 |
| plugin-api | `@failfish-studio/plugin-api` | 插件作者唯一公开入口 |
| apps | `app-editor` `app-player` `app-export-host` | 组装与启动 |
| plugins | `example-plugin` | 插件示例（默认不启用） |

依赖方向只允许上层→下层，包间只允许根入口 import；`bun run check:deps` 强制。详见 [AGENTS.md](AGENTS.md) 与 [docs/architecture.md](docs/architecture.md)。

## 文档

- [架构与依赖规则](docs/architecture.md) · [工程格式](docs/project-format.md) · [摄像机系统](docs/camera.md)
- [材质与着色器](docs/shaders.md) · [积木类与类库](docs/block-classes.md) · [导出与模板](docs/export.md)
- [扩展与插件（第三方风险必读）](docs/extensions-plugins.md) · [云变量](docs/cloud-variables.md)
- [移动端](docs/mobile.md) · [自托管部署](docs/self-hosting.md) · [构建与发布](docs/building.md) · [WASM 路线](docs/wasm-roadmap.md)
- [仓库迁移报告](docs/forks-migration.md)

## 许可

AGPL-3.0-only。上游 TurboWarp / Scratch 版权与许可见 [NOTICE.md](NOTICE.md) 与各分叉仓库。
