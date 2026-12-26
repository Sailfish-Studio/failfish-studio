# MCP 接口

MCP 桥（`packages/editor/src/mcp/mcp.ts`）是**编辑器的外部工具通道**：仅提供工具接口，**不含任何 agent / AI 逻辑**。

## 默认关闭

- 桥默认未启用：**用户在设置 → 外部工具（MCP）中显式开启**（`mcpEnabled`）后才创建通道；关闭时界面不出现任何 AI 入口或占位（AGENTS.md「AI 边界」）。
- 设置中开启过的用户，编辑器启动时自动恢复桥状态（`useMcpRestore`）。
- 未启用时调用任何工具都返回 `{ ok: false, error: 'MCP 桥未启用（请在设置中开启后重试）' }`，绝不抛出。

## 工具清单（9 个）

| # | 工具名 | 输入 schema | 行为 |
|---|---|---|---|
| 1 | `project.getStructure` | {} | 当前工程结构概览：场景/节点/脚本/变量/列表/广播/资源/着色器/材质/动画计数与模块声明 |
| 2 | `project.readManifest` | {} | 工程清单：名称、类型、设置（含舞台尺寸/fps/turbo/云服务器）、libraries/extensions/plugins、导出预设 |
| 3 | `scripts.list` | `nodeId?` | 列出积木脚本（节点/脚本 id、坐标、块数、顶块 opcode）；可按 nodeId 过滤 |
| 4 | `scripts.update` | `nodeId, scriptId, patch{x?,y?,top?,blocks?}` | 更新脚本（patch 的 blocks 为完整积木表替换）；先校验后进 apply（产生一条历史记录） |
| 5 | `scene.listNodes` | {} | 场景树全部节点（id、名称、类型、父子、可见/锁定、脚本数） |
| 6 | `scene.setNodeProps` | `nodeId, patch{name?,visible?,locked?,transform?,object?,camera?,custom?}` | 修改节点属性（对象可改 transform/object 含 say 气泡；摄像机可改 camera 全字段；自定义节点可改 custom 数值/字符串/布尔）；整体校验失败不产生历史条目 |
| 7 | `assets.import` | `name, kind, mime?, base64` | 以 base64 导入字节资产（kind：image/audio/model/font/json；支持 dataURL）；返回 assetId |
| 8 | `project.exportPack` | {} | 当前工程导出为 `.ffpack` 文本（filename + content） |
| 9 | `debug.status` | {} | 运行时调试状态（VM 线程统计等；由宿主经 `setStatsProvider` 注入 getter，无注入时 `{ available: false }`） |

任何工具的异常都收敛为 `{ ok: false, error }`（可读中文），不冒泡。

## 通道

启用后（`enable()`）同时建立两条通道，外部 agent 择一接入：

### 1. BroadcastChannel（跨标签页/跨进程）

```js
const ch = new BroadcastChannel('failfish-mcp');
ch.onmessage = (ev) => {
  const { id, ok, result, error } = ev.data;  // 按 id 匹配请求
};
ch.postMessage({ id: 1, tool: 'project.getStructure', args: {} });
```

请求格式 `{ id: string|number, tool: string, args?: object }` → 响应 `{ id, ok, result | error }`。

### 2. window 桥（同进程直连）

```js
// 编辑器页面的 DevTools console：
const tools = window.__failfishMcp__.listTools();       // [{ name, description, inputSchema }]
const r = await window.__failfishMcp__.callTool('project.getStructure');
```

## 外部 agent 接入示例

**方式一：编辑器页面 console**（最快验证）：如上 window 桥。

**方式二：Node 脚本驱动浏览器**（Playwright/Puppeteer 打开编辑器页面后注入）：

```js
// Playwright 侧：在编辑器页面上下文执行
const result = await page.evaluate(async () => {
  await window.__failfishMcp__.callTool('scene.setNodeProps', {
    nodeId: '<对象节点 id>',
    patch: { transform: { x: 120, y: -40 } },
  });
});
```

或经 BroadcastChannel 从同源的另一个页面（如用户写的本地工具页）发起请求并按 id 收取响应。

## 安全边界

- **仅工具接口**：9 个工具只覆盖「读工程 + 写工程（经统一 apply/历史栈）」；没有文件系统、shell、任意代码执行类工具。
- **无 agent 逻辑**：桥不决策、不循环、不联网——编排与智能在调用方；编辑器只执行被请求的工具。
- **未启用无 UI 入口**：默认关闭时设置之外无任何界面元素、无通道、无全局对象（`window.__failfishMcp__` 不存在、BroadcastChannel 不创建）。
- 工具写操作与人工编辑走完全相同的历史栈/校验路径（projectActions.apply），可撤销。

## AI 边界重申（第十七节规则摘要）

编辑器核心零 AI：**不内置任何 AI 功能、AI SDK、AI 服务端点**。AI 只能以两种受控形态出现：

1. **插件**：第三方经 [extensions-plugins.md](extensions-plugins.md) 通道自行实现（项目不背书、不保证安全）；
2. **MCP**：默认关闭、用户显式启用、仅工具接口（本文档）。

未启用/未安装时界面不出现任何 AI 入口或占位。

## 已知差异（如实记录）

1. `debug.status` 依赖宿主注入 stats getter（编辑器 app 层 `debuggerService` 绑定后可用）；独立创建的桥实例（`createMcpBridge`）无注入时返回 `{ available: false }`。
2. `scripts.update` 的 `blocks` 为**完整积木表替换**（非增量 diff）；调用方需先 `scripts.list` + 自行组装完整表。
