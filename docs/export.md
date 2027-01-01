# 导出与模板

三条导出路径（HTML / 桌面 / 移动端）共用「**运行时 + 资源包**」结构。实现见 `packages/packager/src/`（packager.ts / template.ts / zip.ts / runtime-boot.ts / budget.ts）；导出器贡献经 `registerPackager` 挂到统一注册表（exporter.html / exporter.desktop / exporter.mobile）。

## 三条导出路径的产物结构

### HTML（单文件）

`exportHtml({ doc, assets, playerBundleJs, options })` → 单 HTML 文件（`<工程名>.html`）：

```
<!doctype html>
  <head> …（导出注释：运行时 + 资源包内嵌、着色器运行时按后端编译）</head>
  <body>
    <script>（播放器 IIFE，ff-player.js 全文；</script 防提前闭合）</script>
    <script type="application/json" id="ff-pack">（资源包 JSON；所有 < 转义为 \u003c 阻断注入）</script>
    <script>把 #ff-pack 文本读到 window.__FF_PACK_EL__</script>
```

浏览器直接打开即运行；页面标题默认取工程名。

### 桌面 / 移动（zip）

`exportDesktop / exportMobile({ doc, assets, template, iconAsset?, playerBundleJs })` → zip：

```
project.ffpack     工程资源包（场景树、积木脚本、资产二进制 base64）
runtime.js         播放器运行时（apps/player 的 IIFE 构建产物）
icon.png           应用图标（提供时写入）
<模板文件>         模板自带宿主/资源/清单文件（路径不得与保留名冲突）
README-占位说明.txt 占位模板（无宿主文件时）自动生成的说明
```

文件名 `<工程名>-desktop[-platform].zip` / `<工程名>-mobile[-platform].zip`（工程名做安全文件名化，保留中文）。

## 资源包 .ffpack 格式

`format: 'failfish-pack'`、`version: 1` 的单 JSON 文本（`core/src/pack/pack.ts`）：

```
{ format, version, manifest（id/name/kind/settings/模块声明）,
  project（ProjectDoc，不含资产 bytes）,
  assets（[{ id, name, kind, mime, encoding: 'base64', data }]） }
```

- **往返**：`buildPack → serializePack → parsePack → packToDoc`；资产字节 base64 往返（大数组分块编码）。
- **校验**（`parsePack`，错误为可读中文、不抛出）：format/version、manifest 必填字段、project.formatVersion、资产字段与 base64 合法性、**资产引用闭环**（`project.assets` 每项在 assets 数组有字节；assets 每项被文档引用；id 不重复）。
- `buildPack` 的 `includeAssets: 'all' | string[]` 过滤未包含资产并**一并从 project.assets 移除**，保证引用闭环。
- 编辑器侧 `.ffpack` 导入导出走 `projectManager.importPack / exportPack`；播放器侧经 `bootRuntimePack` 解析（失败渲染可读中文错误页，不白屏）。

## 模板系统

模板 = 描述导出产物结构的 **template.json 清单 + 可选宿主/资源文件**，打成 zip（`template.ts`）。

- **内置模板**（描述型）：`html`（单文件，无宿主二进制）、`desktop-generic` / `mobile-generic`（占位——精简原生宿主二进制由「模板 SDK」提供，files 为空，产物自动附「README-占位说明.txt」）。
- **本地导入 / 自填 URL**：`importTemplateFromFile(file)` / `importTemplateFromUrl(url)`（fetch credentials: 'omit'）。无白名单、不自动联网拉取模板列表——仅在用户动作时调用。
- **版本 + SHA-256**：template.json 必须逐文件声明 64 位十六进制 sha256，导入时逐文件比对（不符即拒绝，可读中文错误）；模板整体指纹（template.json 的 sha256）供展示/复核；`minRuntimeVersion` 声明所需最低运行时版本。
- **平台族校验**：desktop 允许 windows/macos/linux，mobile 允许 android/ios，html 不声明 platform；模板目标（target）与平台不符时导出抛可读错误。
- `buildTemplateZip(...)` 供模板 SDK / 测试构造模板 zip（sha256 自动计算写入清单）。

## 「运行时 + 资源包」共用 runtime-boot

`packager/src/runtime-boot.ts` 的 `bootRuntimePack(packJson, mount)` 是 HTML 导出（内嵌播放器 IIFE）、桌面/移动宿主（apps/export-host 及未来原生壳）与独立播放器共用的**同一运行时**：

```
解析资源包（parsePack → packToDoc，可读中文错误页）
→ 注册表（registerEngine + core-blocks + 内置类库 lib-2d-essentials / lib-math / lib-physics / lib-synth）
→ 按 doc 声明懒加载可选模块（module-3d / module-shaders / module-animation；失败只记录，继续 2D）
→ VirtualMachine + 音频/舞台/合成器/物理服务（vm.services）
→ 全屏 letterbox 舞台（保持宽高比黑边）+ 输入（键盘 → vm.setKeyPressed；指针 → 世界坐标）
→ SceneRuntime 启动 + 绿旗自动启动 + 全屏按钮 + 错误边界（window.onerror 横幅，不白屏）
```

编辑器与导出产物的**运行时语义一致**：同一 VM、同一引擎、同一注册表协议。

## 体积预算

`budgets.json`（gz 前体积，`scripts/perf-budget.ts` 门禁）+ `packager/src/budget.ts` 的 `checkExportBudget(bytes, budgetKb)`：

| 产物 | 预算 | 说明 |
|---|---|---|
| editor 全部 JS | 1600 KB | 当前实测约 979 KB（随模块并行开发浮动） |
| editor 首屏 JS（入口 chunk） | 1100 KB | 当前实测约 849 KB（懒加载模块分包不计入） |
| player 全部 JS | 800 KB | 当前实测约 283 KB（IIFE 单文件约 290 KB，gzip 后约 90 KB） |
| export-host 全部 JS | 300 KB | 当前实测约 244 KB |

> 「player 92KB」指 gzip 后实测体积（约 90 KB，随版本浮动）；CI 门禁按 **gz 前**字节数对 800 KB 预算判定。

## 禁止 Electron 式打包

**导出产物 = 宿主 + 资源包 + 运行时**。绝不打包 Electron / Chromium / Node 或任何整包浏览器：

- 桌面/移动宿主是**精简原生宿主二进制**，由「模板 SDK」提供——当前内置 desktop-generic / mobile-generic 为描述型**占位模板**，产物仅验证装配管线（README-占位说明.txt 中明示），把 zip 拖入 apps/export-host 即可运行验证。
- 上游 TurboWarp packager 分叉不复用（见 [forks-migration.md](forks-migration.md)），导出管线按新架构全量重写。

## 运行时着色器编译语义

着色器**不在导出时预编译锁死**：运行时按后端编译（WebGPU→WGSL / WebGL→GLSL），失败回退默认材质/直绘；预留 `window.FailfishPlayer.reloadShader(id)` 钩子由 module-shaders 挂接（详见 [shaders.md](shaders.md)）。

## CI 冒烟

- `packages/packager/test/packager.spec.ts`：zip 往返、模板校验错误分支、exportHtml 内嵌与注入防护、桌面/移动 zip 结构、budget 阈值、注册贡献。
- 类库装载冒烟由 `bun run test` 覆盖（registerBuiltinLibrary / register / pending 恢复）。
- E2E 冒烟（`apps/editor/e2e` + 根 `playwright.config.ts`）在 CI 的 e2e job 中构建后以 preview 产物运行（见 [building.md](building.md)）。

## 已知差异（如实记录）

1. 编辑器「导出 HTML」菜单当前经 TopBar 的运行期鸭子探测调用 packager（探测 `exportHtml` 等候选函数名），导出的下载由壳层完成——菜单入口与 `ExportPreset`（工程文档的导出预设字段）尚未打通预设化配置。
2. `ExportTargetResult.blob` 字段名提示了历史遗留：内容是 `Uint8Array`，不是 Blob。
