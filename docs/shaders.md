# 材质与着色器

材质/着色器系统由三部分组成：**工程模型**（core 的 `ShaderAsset` / `MaterialAsset`）、**可选模块 module-shaders**（编译服务、内置库、后处理链、节点图、面板）与**运行时语义**（导出不预编译，按后端编译）。类型定义见 `packages/core/src/project/model.ts`，模块实现见 `packages/module-shaders/src/`。

## 工程模型

```ts
interface ShaderAsset {
  id: string;
  name: string;
  language: 'glsl' | 'wgsl' | 'both';   // 双后端：both = vertex/fragment 内含 GLSL 与 WGSL 两版
  vertex: string;                        // 源码
  fragment: string;
  params: ShaderParam[];                 // name + type(float/int/bool/vec2/vec3/vec4/color/texture) + default
}

interface MaterialAsset {
  id: string;
  name: string;
  shaderId: string | null;               // 引用 ShaderAsset（删除 shader 时自动置 null）
  uniforms: Readonly<Record<string, Value>>;
  textures: Readonly<Record<string, string>>;   // 纹理槽 → 资源 id
  blend: 'normal' | 'add' | 'multiply' | 'screen';
}
```

编辑经 core mutations（`addShader/updateShader/removeShader/addMaterial/...`）完成，全部进统一撤销历史；`removeShader` 会把引用它的材质 `shaderId` 置 null。

## 内置着色器库

module-shaders 的 `BUILTIN_SHADERS`（`src/builtin.ts`，可一键导入工程文档，自动生成新 id 并重名去重）：

| key | 名称 | 用途 |
|---|---|---|
| `unlit` | 无光照（纯色） | 基础片元颜色 |
| `lambert` | 基础光照（Lambert） | 漫反射 + 环境光 |
| `pbr` | 基础 PBR（简化 metallic/roughness） | 简化金属度/粗糙度 |
| `particle` | 粒子（UV 动画示例） | UV 动画 |
| `skinning-placeholder` | 蒙皮占位（骨骼动画联动） | 蒙皮着色器变体占位；2D 部件蒙皮由 module-animation 的部件渲染路径承担（ff.skeleton-2d/2 部件绑定） |
| `post-blur` | 后处理 · 模糊（两 pass 高斯） | 后处理链 |
| `post-tonemap` | 后处理 · 色调映射（ACES 近似） | 后处理链 |
| `post-fxaa` | 后处理 · 抗锯齿（FXAA） | 后处理链 |
| `post-grading` | 后处理 · 调色 | 后处理链 |

其中 unlit / lambert / post-blur 提供 WGSL 版本（`language: 'both'`）。

## 编译服务

### GLSL（WebGL2）

`compileGLSL(gl, { vertex, fragment })`（`src/compile/glsl.ts`）：编译 + 链接，返回 `{ ok, program }` 或 `{ ok: false, errors, log }`。

- **错误行列映射**：`parseGlslErrors` 解析驱动日志 `ERROR: <id>:<line>[:<col>]: <message>`，行列**从 1 起**（0 = 无信息）；多行日志逐条解析，无法解析的行并入 message。编辑器据此高亮。
- 浏览器态由着色器面板「编译」按钮触发；无 WebGL2 环境返回可读错误（可保存源码，只是无法在线验证）。

### WGSL（WebGPU）

`compileWGSL(device, code)`（`src/compile/wgsl.ts`）：

- `detectWebGPU()` 检测 `navigator.gpu`；WebGPU 类型按最小结构接口定义（不引入 `@webgpu/types` 依赖），node 环境与不支持 WebGPU 的浏览器安全走「不可用」分支并返回可读错误。
- 错误经 `compilationInfo` 的 messages 解析，`line_number/column_number`（WebGPU 0 起）+1 映射到 1 起行列。
- 面板挂载时模块级单例初始化 GPUDevice（状态机：idle→requesting→ready/failed/lost/unsupported，设备丢失自动清空可重试）：WGSL 在面板内**真实在线编译**（compileWGSL + compilationInfo 行列映射），失败保持上一版；无设备时按状态显示精确降级文案（仅保存）。

### 缓存（PipelineCache）

`PipelineCache` 以**源码 hash → { 源码, 校验状态 }** 持久化到 IndexedDB（IndexedDB 不可用时降级内存缓存）。注意：WebGL program / WebGPU pipeline 对象本身不可结构化存储，v1 缓存的是「源与验证状态」，命中时跳过重复的编译验证（或提示曾验证通过），**不缓存编译产物对象**。

### 热重载与「失败保留上一版」

着色器编辑面板（`ShaderEditorPanel`）：

- 草稿变化**防抖 400ms** 后自动编译并应用到预览小球（unlit/lambert 球）；**编译失败保持上一版画面**，编辑器内草稿不丢。
- 「保存」经 `projectActions.apply + updateShader` 写入工程文档并进撤销历史；未编译通过也可保存（在线校验只是辅助）。
- 预览失败/编译服务不可用时静默回退，不影响面板其他功能。

## 运行时编译语义（导出与播放器）

- **导出不预编译、不锁死后端**：HTML / 桌面 / 移动三条导出路径的产物注释与 README 均明示「着色器在运行时按后端编译（WebGPU→WGSL / WebGL→GLSL）」，不在导出时预编译。
- **按后端选择**：运行时探测 WebGPU → 用 WGSL 源；否则 WebGL2 → GLSL 源；再不可用 → 回退**默认材质**（module-3d 渲染器内置 GLSL 程序）。
- **回退默认材质**：后处理链任何失败（无 WebGL2 / 编译失败 / 资源不可用）一律**回退直绘**（无后处理，舞台功能不破坏）。
- 预留全局钩子 `window.FailfishPlayer.reloadShader(id)`：`packager/runtime-boot` 在 module-shaders 装载时若其导出 `reloadShader` 则挂接（**当前 module-shaders 未导出该函数，钩子保持预留未挂接**，如实标注）。

## 后处理链（v1 实际生效路径之一）

Canvas2D 本身没有着色器——后处理真正跑在 **WebGL2 离屏画布**上（`src/postprocess.ts`）：把 2D 舞台结果作为纹理 → 按链顺序逐个跑用户 fragment shader 的全屏 pass → 输出回目标 2D 上下文。

- **effects 桥（场景级 post 状态）**：`post:enable:<shaderKey>`（1=启用）、`post:strength:<shaderKey>`（默认 1）、`post:param:<shaderKey>:<name>`；启用顺序 = 写入顺序（`enabledPostChain()` 读取）。
- **积木**：`ff.shader.post.enable`（启用后处理 %SHADER）、`ff.shader.post.strength`（强度）、`ff.shader.post.disableAll`（禁用全部）。
- **apps 集成点**：编辑器 StagePanel 在 2D 舞台渲染完成后调用 `attachPostPipeline({ scene }, () => stageCanvas)`，每帧末应用链。

## 材质（v1 实际生效路径）

v1 材质的实际作用面是两条（module-shaders `src/material.ts` 文件头如实声明）：

1. **后处理链**（全屏）：`applyMaterialToPost` 把材质的 shader + uniforms 作为一条后处理 pass 启用（经 post: 桥）。
2. **mesh 颜色统一覆盖**：`applyMaterialToMeshColor` 把材质的颜色类 uniform（u_color）写回 mesh 节点的 `color` 属性（文档变更，走宿主 apply 入撤销历史）。

材质面板提供 CRUD、uniform/纹理槽编辑与**变体**（命名的 uniform 覆盖集；因 core 模型无变体字段，v1 以 JSON 字符串存于 `uniforms['__variants__']` 保留键，读取时经 `effectiveUniforms` 过滤）。另有 `mat:object` effects 桥键（对象 → 材质绑定，值为材质 1 起序号）供未来渲染器消费——module-3d 的 Renderer3D v1 不读取它。

## 节点图与代码互转（尽力而为）

`src/nodegraph.ts`：

- `graphToGLSL(graph)`：对 `ShaderGraph`（nodes: output/uniform/constant/add/multiply/texture/uv/color/time，links）做拓扑求值，生成完整可编译的 `#version 300 es` 片元着色器；端口类型 float/vec4，类型不匹配、缺 output、输入未连线均抛**可读中文**的 `ShaderGraphError`。
- `graphFromSource(source)`：**尽力而为**——识别 uniform 声明与主输出模式，还原「uniform 节点 + output 节点」骨架图；无法识别时返回 `null`（调用方保留源码不覆盖）。

## WebGPU / WebGL 回退策略

```
navigator.gpu 存在 → 请求设备 → WGSL 路径
        │ 不可用 / 失败
        ▼
WebGL2 上下文 → GLSL 路径（module-3d 渲染器、后处理链）
        │ 不可用 / 编译失败
        ▼
回退：2D 引擎直绘（Canvas2D）+ 默认材质（内置 GLSL 程序）/ 直绘（无后处理）
```

任何一级失败都只影响视觉效果，不破坏舞台与编辑器（失败隔离）。

## v1 实际生效路径（如实说明）

- **后处理链**：已实现（WebGL2 离屏 + 全屏 pass，见上）。
- **mesh 颜色**：module-3d 的 mesh 节点 `props.color` 经内置 GLSL 程序 + 灯光 uniforms 渲染；材质面板的「应用到 mesh」即统一覆盖该颜色。3D 灯光（light 节点 props + `3d:light:*` effects 桥）参与 uniform 计算。
- **未实现**（模块文件头「未竟项」如实标注）：2D 对象逐对象滤镜（ghost/颜色映射到着色器）、WebGPU 渲染管线、`mat:object` 绑定的渲染消费、蒙皮（skinning-placeholder 为占位）。

## 已知差异（如实记录）

1. brief 中「v1 实际生效路径（后处理链 + mesh color）」与实现一致；但「节点图与代码互转」仅为骨架级（graphFromSource 只还原 uniform+output 骨架），完整双向互转未实现。
2. `window.FailfishPlayer.reloadShader` 钩子预留未挂接（module-shaders 未导出 reloadShader）。
3. WGSL 在线编译由面板的 GPUDevice 单例完成；无 WebGPU/设备丢失时降级为仅保存并给出重试入口。
