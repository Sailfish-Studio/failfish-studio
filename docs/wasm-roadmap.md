# Rust / WASM 路线

全量 TS 重写完成后，进入 Rust/WASM 优化阶段。本文档是进入条件、优先顺序与技术方案的约定；**当前仓库不含任何 wasm 资源**（`packages/engine/src/wasm/bridge.ts` 仅为骨架模式，v1 全部为 TS 实现回退）。

## 进入条件（门禁）

| 条件 | 状态 |
|---|---|
| 全量 TS 重写（放弃 SB3 生态兼容） | ✅ 完成 |
| 模块化拆分（core/engine/editor/ui/lib/module/packager/plugin-api/app 分层，check:deps 强制） | ✅ 完成 |
| Vite 8（Rolldown）构建 | ✅ 完成 |
| **核心功能稳定 = CI 门禁全绿**（gate job：依赖图 → tsc → build → Vitest → 体积预算；e2e job：Playwright） | ⏳ 前置条件——进入 Rust/WASM 阶段前，CI 必须持续全绿 |

进入即追加 `jobs.wasm`（wasm 构建门禁；当前 CI 中的注释占位见 `.github/workflows/ci.yml`）。

## 优先顺序

按「热路径收益 × 风险」排序：

1. **渲染管线**（2D 批处理 / 变换复合；Canvas2D → 保留，WebGL/WebGPU 侧下沉）
2. **音频**（解码与 DSP）
3. **积木热路径**（VM sequencer 的输入求值 / 值转换）
4. **摄像机 / 骨骼 / 3D**（mat4 / 姿态求解 / GLTF 解析）
5. **着色器编译缓存**（源 hash 校验与预处理）
6. **工程解析序列化**（.ffpack JSON / base64）
7. **压缩哈希**（zip / CRC32 / sha256）
8. **造型图像处理**（位图缓存与像素操作）

## WasmBridge 模式

`engine/src/wasm/bridge.ts` 已定义骨架模式，所有 wasm 化一律经此接入：

- **流式实例化**：`register(name, url, tsFallback)` **同步返回 TS 实现**，调用方立刻可用；后台以 `WebAssembly.instantiateStreaming` 流式加载 `url`。
- **成功切换**：加载完成后 `activeWasm[name] = 实例导出对象`，`wasmActive(name) === true`，此后 `active<T>(name)` 取用（导出形状由注册方保证）。
- **TS 回退 / 失败静默**：任何失败（无 WebAssembly/网络错误/编译错误）都**静默回退到 TS 实现**，绝不影响调用方；同名重复注册视为替换。
- `list()` 返回注册项与激活状态快照；`clear()` 供模块卸载/热重载。
- 注意：`url` 由模块注册方提供（用户自填地址），**引擎自身不内置任何网络资源**——自托管 wasm 资产与模板分发同策略（用户显式提供地址）。

## Bun + Vite 集成约定

- wasm 产物作为**可选模块/静态资产**分发（不进首屏 bundle；与 module-* 的懒加载分包同路），`WasmBridge.register` 的 url 指向自托管静态地址。
- TS fallback 与 wasm 实现共用同一接口类型（注册方保证形状）；测试（Vitest node 环境）始终走 TS fallback 路径，wasm 激活路径以浏览器 E2E 验证。
- 构建管线：wasm 由 Rust 侧产出（wasm32-unknown-unknown，wasm-bindw 之类绑定由模板 SDK 约定），CI 的 `jobs.wasm` 校验产物存在 + 大小预算；**不在 Vite 构建内编译 Rust**（保持 `bun run build` 纯静态、无工具链依赖）。

## 语义与格式不变约束

- **运行时语义不变**：同一积木执行协议（`run(ctx)` → void/Promise/Generator）、值语义（toNumber/compareValues）、云变量协议、渲染坐标系（[camera.md](camera.md)）在任何 wasm 路径下逐位一致；TS 与 wasm 实现共用同一测试基线（Vitest 断言同时跑两条路径是进入 wasm 阶段的验收项）。
- **工程格式不变**：`ProjectDoc`（formatVersion 1）与 `.ffpack`（failfish-pack v1）结构、校验错误码稳定；不兼容变更必须升版本并写迁移说明（[project-format.md](project-format.md)）。
- 失败隔离不变：wasm 加载失败 = TS fallback，不崩溃、不降功能。

## 逐模块推进清单

| # | 模块 | 接入点（WasmBridge name 建议） | 验收 |
|---|---|---|---|
| 1 | 渲染管线 | `render.pipeline` | 帧时间回归 ≤ TS 基线；E2E 截图一致 |
| 2 | 音频 | `audio.dsp` | 解码/混音结果与 TS 一致 |
| 3 | VM 热路径 | `vm.values` / `vm.eval` | Vitest 全量值语义用例双路径通过 |
| 4 | 摄像机/骨骼/3D | `math.mat4` / `anim.pose` / `mesh.gltf` | mat4 求逆往返等既有 spec 双路径通过 |
| 5 | 着色器编译缓存 | `shader.cache` | hash/校验与 TS 一致 |
| 6 | 工程解析序列化 | `pack.parse` | .ffpack 往返字节一致 |
| 7 | 压缩哈希 | `util.zip` / `util.sha256` | zip 往返/CRC/sha256 已知向量一致 |
| 8 | 造型图像处理 | `image.bitmap` | 解码结果与 createImageBitmap 一致 |

每步推进都保持「TS fallback 永远可用」，产物体积计入 `budgets.json` 相应预算。

## 已知差异（如实记录）

1. brief 中优先顺序第 8 项「压缩哈希」与第 6 项「工程解析序列化」在本文档按「packager 实际用到的 zip/sha256 与 JSON 序列化」拆分表述；语义一致。
2. 当前 `WasmBridge` 无任何注册方（零 wasm 资源）；`jobs.wasm` 注释占位于 CI。
