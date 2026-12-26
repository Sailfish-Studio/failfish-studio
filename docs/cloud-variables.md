# 云变量

云变量沿用 **TurboWarp 云变量服务器协议**。客户端实现见 `packages/core/src/cloud/cloud-client.ts`（无 UI 依赖、任何失败不抛出）。

## 服务器与配置

- 默认服务器 `wss://clouddata.turbowarp.org`（继承自 TurboWarp 分叉，见 [forks-migration.md](forks-migration.md)「保留项」）。
- 可在**设置 → 云变量**中修改服务器 URL 与用户名（编辑器 `EditorSettings.cloudServerUrl / cloudUsername`，localStorage 持久化）。这是本产品**默认允许的唯一网络端点**：仅当项目使用云变量（`☁` 开头）且连接云服务器时发起。`ProjectSettings.cloudServerUrl` 为 `null` 时该工程禁用云变量。
- 设置中的说明文案如实标注：「默认 wss://clouddata.turbowarp.org——继续使用 TurboWarp 云变量服务器」。

## 协议（JSON over WebSocket）

- **握手**：连接建立后发送 `{"method":"handshake","project_id":"<id>","user":"<用户名>"}`。
- **上行 set**：`{"method":"set","name":"☁ xxx","value":"123"}`。
  - 变量名必须以 **`☁`** 前缀开头（工程校验错误码 `variable.cloud-prefix`：云变量名必须以 ☁ 开头）；
  - 值**只能是数字**（number 或可解析的数字字符串），非法调用直接 no-op 并回调 `onError`（可读原因），不抛出。
- **下行**：服务器消息以 **`\n` 分隔 JSON 批量下发**；客户端逐行解析，忽略空行与非法行，只接受 `method: 'set'` 且值为有限数字的消息，回调 `onChange({ name, value })`。
- **close code 中文映射**（`CLOUD_CLOSE_CODE_MESSAGES`）：

| code | 含义 |
|---|---|
| 4000 | 云变量服务器要求登录（未验证用户不能使用云变量） |
| 4001 | 用户名不合法 |
| 4002 | 没有该项目的云变量访问权限 |
| 4003 | 连接过于频繁，请稍后再试 |
| 4004 | 项目不存在或未开启云变量 |
| 4005 | 连接已被服务器关闭（超时） |
| 4006 | 云变量协议错误 |

其他 close code 报告为「连接意外关闭（code N: reason）」。

- **重连**：非用户关闭的失败**单次重试**（重试过即转 error 态）；`close()`（用户动作）不重试。
- 回调（`onStatus / onChange / onError`）抛错都被吞掉，不冒泡。

## 编辑器侧 CloudSync 桥（仅上行 v1）

`packages/editor/src/runtime/runtime.ts` 的 `createEditorRuntime(opts)`：

- 提供 `opts.cloud = { client, projectId }` 时启用桥：VM 的 `var-changed` 事件中，**`☁` 开头变量的写入 → `client.set(name, value)` 上报云服务器**（仅运行期间上行）。
- 下行（服务器 → 编辑器写回变量）v1 **不处理**——`onChange` 由调用方自行接线。
- `start()`：`loadDoc + greenFlag` → `client.connect()`（异步进行，失败只记录不阻断启动）；`stop()`：`vm.stopAll + client.close`。

> **已知差异（如实记录）**：当前 VM 的 `var-changed` 事件负载为 `{ id, value, cloud }`（变量 **id**），而桥按 `{ name, value }`（变量**名**）读取——两者形状不匹配，上行桥按现实现不会命中任何变量。另外 apps/editor 的实际运行时组装（`apps/editor/src/runtime/editor-runtime.ts`）v1 尚未接入 `createEditorRuntime` 的云桥（编辑器内云变量暂无端到端通路）。修复时需在桥内按 `doc.variables` 把 id 解析回 `☁` 名。

## 导出产物中的云变量行为

- 导出的 HTML / 桌面 / 移动产物共用 `packager/runtime-boot`：**v1 不连接云变量服务器**（bootRuntimePack 不创建 CloudClient）——导出产物中的 `☁` 变量退化为本地变量语义。
- 这与「三条导出路径共用同一运行时」不冲突：云变量桥属编辑器侧运行时组装（`createEditorRuntime`），不在导出引导内；导出产物接入云数据属后续路线（协议已就绪，见上）。

## 与工程的交互

- 云变量在「变量」面板创建/切换：名字强制 `☁` 前缀（校验错误码 `variable.cloud-prefix`）。
- `CloudClient.set` 的名称与值约束（☁ 前缀、仅数字）与积木侧一致：`ff.variable.set/change` 写入后经 `emitVarChanged` 广播 `{ id, value, cloud }`（`cloud` 标记来自工程声明）。
