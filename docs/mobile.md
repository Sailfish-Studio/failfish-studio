# 移动端

编辑器为触屏优先适配：进入条件 + 布局 + 积木触屏交互 + 虚拟按键条 + PWA。相关实现：`apps/editor/src/mobile/`（useMobileMode / MobileLayout / VirtualKeys / pwa-install）、`apps/editor/src/workspace/drag-controller.ts`（统一拖拽控制器）、`apps/editor/public/`（manifest.webmanifest / sw.js）。

## 进入条件与手动切换

`useMobileMode`：

- 自动进入：**`pointer: coarse`（粗指针/触屏）或视口宽度 < 900px**。
- TopBar 的「移动模式」按钮**手动切换优先**；自动检测只在**指针类型环境变化**（matchMedia change）时重新同步，避免覆盖用户选择。

## 布局（MobileLayout）

- **竖屏：舞台优先** —— 舞台占上方大部分，底部可折叠抽屉（Tabs：积木 / 场景 / 检查器 / 调试 / 历史），抽屉进出经 View Transition。
- **横屏：双栏紧凑** —— 舞台 | 面板页签。
- 面板内容经注册表贡献解析（候选 id 按序探测，面板未注册时显示占位提示，不崩溃）；触控目标全部 ≥ 44×44px（CSS 保证，AGENTS.md 动效要求）。

## 积木触屏交互（drag-controller）

统一拖拽与视图控制器（`workspace/drag-controller.ts`）的触屏语义：

| 操作 | 行为 |
|---|---|
| 长按 **250ms** | 进入拾取/拖拽（触屏）；长按前移动 > 12px 视为滚动/平移，取消拾取 |
| 鼠标/笔移动 | 超过 **4px** 阈值即进入拖拽 |
| 点击积木（onPick） | 进入「粘性拖拽」：拖影跟随指针，下一次按下放置，Esc / 点到工作区外取消 |
| 空白单指拖拽 | 平移工作区 |
| 双指 | 捏合缩放（两指距离比）+ 双指平移（中点位移） |
| 滚轮 | Ctrl/Cmd+滚轮缩放（触控板捏合）、Shift 横向平移、默认平移 |
| 吸附 | 落点候选（next/above/branch/input）在 **24px** 屏幕距离内吸附，槽位高亮提示 |
| 删除 | 拖到调色板区域 = 删除（trash） |
| 提交 | **无事务方案**：拖拽期间不 apply，落点一次 apply（单次历史记录）；拖到无效区域 = 什么都不做 |

工作区缩放范围 0.25–3（drag-controller 侧钳制）。

### Pointer Events 统一三输入——修复 Scratch 触屏根因的方式

Scratch（scratch-blocks）的触屏问题根因在于**双事件路径**：鼠标走 mouse 事件、触摸走 touch 事件 + `touchend` 模拟点击的启发式，再叠加固定间隔 throttle——touchend 时机不定导致拖拽丢帧/误触，节流导致移动跟手性差。

本仓库的做法（`drag-controller.ts` + 引擎 `InputTracker`）：

1. **Pointer Events 单一路径**统一鼠标/触摸/触控笔：`pointerdown/move/up/cancel` + `pointerId` 追踪，无需 touchend 模拟点击。
2. **pointer capture**：`setPointerCapture(pointerId)` 保证移出元素仍持续追踪；`pointerup/pointercancel` 挂 window，舞台外释放不丢状态。
3. **rAF 合并代替 throttle 丢帧**：拖影更新 `queueUpdate` 只记录最新指针位置，统一到 `requestAnimationFrame` 回调消费——高频率 pointermove 被**合并为每帧一次**（不丢移动、不延迟）。
4. 触屏用**长按 250ms 拾取**替代鼠标的移动阈值，长按前的移动交还给页面滚动（`touch-action` 配合），拖拽目标区域 `touch-action: none`。

## 虚拟按键条（VirtualKeys）

移动模式（或桌面开启「移动端辅助」设置 `mobileAssistOnDesktop`）时悬浮显示、可收起：

- **撤销 / 重做**：直接触发命令中心。
- **Shift / Ctrl / Alt 按住态**：模块级 `virtualModifiers`；App 的全局快捷键分发在无实体修饰键命中时，用按住态**合成带修饰的 KeyboardEvent 重试一次**（触屏可用 Ctrl+Z 等组合）。
- **方向键**：向聚焦元素派发合成 keydown/keyup。
- 窗口失焦/卸载时自动释放按住的修饰键，避免粘滞。

造型编辑器（画布 `touch-action: none`）与动画时间轴等编辑面同样按触屏目标尺寸（≥44px）适配。

## PWA

- **manifest**（`public/manifest.webmanifest`）：name `failfish Studio`、`display: standalone`、`start_url: /`、主题色 `#3f79e8`、图标 icon.svg（any + maskable）。
- **Service Worker**（`public/sw.js`，仅生产构建 + `https` 或 `localhost` 环境注册，开发服务器不注册避免缓存干扰 HMR）：
  - install：预缓存 app shell（`/`、`/index.html`、manifest、图标；单条失败不阻塞整体）并 skipWaiting；
  - activate：清理旧版本缓存并立即接管；
  - fetch（仅同源 GET）：导航请求 **cache-first**（离线可用，网络成功后回填）；静态资源 **stale-while-revalidate**。
- **离线项目**：项目数据持久化于 OPFS（`failfish-projects/<id>/`；OPFS 不可用回退 IndexedDB，见 [project-format.md](project-format.md)）——离线时可继续编辑本地工程。
- **安装提示**：捕获 `beforeinstallprompt` 后顶栏出现「安装到主屏幕」按钮，`promptInstall()` 触发系统安装；`appinstalled` 后移除入口。
- **更新流程**：`controllerchange`（非首次接管）→ toast「已更新到新版本，刷新页面后生效」；首次安装静默。
- **iOS 说明**：iOS Safari 不支持 beforeinstallprompt——检测到 iOS 且未 standalone 时显示提示文案「用 Safari 打开本页 → 分享 → 『添加到主屏幕』」。

## 性能预算与 CI 门禁

- 产物体积门禁：`scripts/perf-budget.ts` + `budgets.json`（editor 全部 JS 1600KB / 首屏 1100KB / player 800KB / export-host 300KB，gz 前体积；当前实测见 [export.md](export.md)）。
- CI（`.github/workflows/ci.yml`）：gate job（依赖图 → tsc → build → vitest → 体积预算）+ e2e job（build 后 Playwright Chromium 冒烟，preview 产物）。
- 触屏交互不设单独 CI 用例（Playwright 触屏手势在冒烟矩阵之外）；积木触屏参数（长按 250ms / 阈值 4px / 取消 12px / 吸附 24px / 缩放 0.25–3）以实现常量为准。

## 已知差异（如实记录）

1. brief 提及「造型/动画编辑器大号手柄」：造型编辑器已按触控目标尺寸与 `touch-action: none` 适配；动画时间轴（module-animation 面板）适配在并行开发中。
2. 播放器（导出产物）v1 的舞台输入只接键盘与主指针（`vm.setPointerDown`），无移动端专用手势（双指缩放舞台等）。
