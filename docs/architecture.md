# 架构与依赖规则

failfish Studio 是一个自托管、静态部署、无后端、无账号系统的创意编程工具：脚本由积木搭成，工程以场景树组织，能力以模块/类库装卸。本仓库为全量 TS/TSX 重写（放弃 SB3 生态兼容），以 TurboWarp 分叉为迁移基线（见 [forks-migration.md](forks-migration.md)）。

## 分层总览

```
┌───────────────────────────────────────────────────────────┐
│ apps（app-editor / app-player / app-export-host）          │ 只做组装与启动
├───────────────────────────────────────────────────────────┤
│ plugins/*        ← 仅可依赖 plugin-api                       │
│ plugin-api       ← 插件作者唯一公开入口（类型门面）            │
├───────────────────────────────────────────────────────────┤
│ ui            设计系统 · 动效原语 · 组件库 · 积木视觉           │
│ editor        状态 · 命令 · 历史 · 项目管理 · 加载器 · MCP     │
│ engine        渲染 · 摄像机 · 音频 · 输入 · 场景运行时 · WASM 桥│
│ core          VM · 积木执行 · 工程模型 · 资源包 · 事件总线      │
│               统一模块注册表 · 云变量客户端                     │
└───────────────────────────────────────────────────────────┘
   lib-2d-essentials / lib-math / lib-physics / lib-synth（类库，layer=library，只依赖 core）
   module-3d / module-shaders / module-animation（可选模块，懒加载，失败隔离）
   packager（layer=packager；含运行时引导 runtime-boot，组装 engine + 内置类库，
   并按工程声明懒加载可选模块——HTML 导出与桌面/移动宿主共用同一运行时）
```

## 硬规则（CI 强制，见 scripts/check-dependency-graph.ts）

1. **依赖方向只允许上层 → 下层**；禁止反向、跨层与子路径直连内部实现。
2. 包间只允许 `import '@failfish-studio/<name>'` 根入口；任何 `@failfish-studio/x/y` 子路径 import 都会被依赖图校验拒绝。
3. core 不 import engine/editor/ui；engine 不 import editor/ui；ui 不 import engine（engine 的能力经 editor 服务或 apps 注入）。
4. 禁止循环依赖（DFS 检测）。
5. 外部依赖必须声明在使用包的 package.json（或根 devDependencies）。

层级允许表：

| ffLayer | 允许依赖的内部包 |
|---|---|
| core | （无） |
| engine | core |
| editor | core, engine |
| ui | core, editor |
| library（类库） | core |
| module（可选模块） | core, engine |
| packager | core, engine, lib-2d-essentials, lib-math, lib-physics, lib-synth, module-3d, module-shaders, module-animation（导出运行时引导） |
| plugin-api | core, engine, editor |
| app | 任意内部包（仅根入口） |
| plugin | 仅 plugin-api |

## 统一注册表（core/registry）

一切扩展点经 `RegistryHub` 挂载，新增功能优先做成注册项而不是改核心代码：

```ts
const hub = new RegistryHub();
hub.modules.register(manifest);            // 模块清单
hub.modules.addContribution(panel);        // 面板 / 命令 / 菜单 / 工具栏 / 设置
hub.modules.addContribution(cameraType);   // 摄像机类型 / 节点类型 / 导出器 / 资源类型
hub.blockClasses.registerClass(def, mod);  // 积木类（运行时类数据库）
await hub.modules.load('module-3d');        // 懒加载（失败隔离，永不冒泡）
await hub.modules.unload('module-3d');     // 卸载：贡献与积木类自动同步移除
```

- **贡献类型**：panel / command / menuItem / toolbarItem / setting / nodeType / cameraType / exporter / resourceType / stageTool（类型定义见 `core/src/registry/manifest.ts`）。
- **模块清单**：id、版本、依赖、加载方式（static/lazy）、权限、是否可选、来源（builtin / user-file / user-url）。
- **失败隔离**：任何可选模块或插件加载失败、抛错、崩溃只影响自身（ModuleRegistry.load 全捕获），核心不因可选模块缺失而报错。

## 积木执行（core/vm）

- 执行协议：`run(ctx)` 返回 `void | Promise | Generator`；`yield` = 协作式暂停到下一帧；C 型积木子栈经 `ctx.runBranch(i)` 生成器委托执行；循环/条件块在自身 generator 内捕获「跳出循环」信号。
- 节奏：非 turbo 每线程每帧 1 块；turbo/warp 过程跑到帧预算耗尽；同步块数防呆上限。
- 语义：Scratch 值语义（数字/字符串互转）；停止三态（全部/本脚本/本对象）；克隆变量快照；广播并等待；过程调用帧栈与返回值；断点/暂停/单步。
- 类库桥：`vm.services`（音频/舞台等服务的定位器）+ `vm.stageWidth/stageHeight`。类库块拿不到服务时安全 no-op。
- 缺失积木：opcode 解析失败 → `missingOpcodes` 记录 + 线程安静终止 + 界面标记「缺失积木」，不崩溃不静默丢弃。

## 渲染与场景（engine）

- SceneRuntime 组装帧：`vm.step` → CameraManager（按场景激活摄像机计算 2D/3D 视图、跟随、边界、画中画）→ CanvasRenderer2D（背景/网格/zIndex 排序绘制/视口剔除/PiP/UI 层独立正交摄像机）。
- 3D 场景经 `setScene3DRenderer` 分发到 module-3d 注册的渲染器；未启用画占位「3D 模块未启用」。
- 坐标系约定：2D 世界 = 舞台中心原点，+x 右、+y 上，rotation 度（逆时针为正）；3D 右手系 +Y 上，yaw/pitch 弧度、fov 度。

## 编辑器服务（editor）

- 状态：`useProjectStore`（文档 + 快照式统一撤销/重做）+ `useUiStore`（界面偏好/工作区/面板/toast，localStorage 持久化）。
- 历史：`historyStack`（200 条上限、400ms 同标签合并、任意点跳转）；脚本/造型/声音/场景/摄像机/材质/属性编辑全部进同一历史栈。
- 项目：`projectManager`（OPFS 优先 IndexedDB 兜底、缩略图、标签、回收站、最近、导入导出 .ffpack）。
- 模块来源：`loadModuleFromFile/Url`（用户本地文件或自填远程地址；结构校验 + 错误隔离；无白名单、不自动联网）。
- 运行时组装：`createEditorRuntime`（注入 VM/引擎实例与云变量桥）。
- MCP：`mcpBridge`（默认关闭；仅工具接口，无任何 agent 逻辑；BroadcastChannel + window 桥）。

## 首屏与懒加载

首屏只含 core + editor + 基础 ui + engine（2D）+ 内置类库；module-3d、module-shaders、module-animation、packager 运行时引导均按需动态 import（Vite 分包）。CI 体积门禁：`scripts/perf-budget.ts` + `budgets.json`。

## 技术栈基线（统一对齐，不留降级路径）

Bun 1.5.0 · TypeScript 7.1.2（Go 原生 tsc，`bun run typecheck`）· Vite 8.4.6（Rolldown）· React 19.3.1 · Zustand 5.1.1 · Tailwind CSS 4.3.5。全部精确锁定。

## CI 门禁

`bun run ci` = 依赖图校验 → tsc --noEmit → 构建 → Vitest → 体积预算。WASM 构建门禁在 Rust/WASM 阶段（第二阶段）后追加（见 [wasm-roadmap.md](wasm-roadmap.md)）。
