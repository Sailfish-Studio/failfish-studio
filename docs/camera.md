# 摄像机系统

摄像机是**场景节点**（`type: 'camera'`，见 [project-format.md](project-format.md)），由引擎的 `CameraManager` 每帧解析为视图快照，交给渲染器。实现见 `packages/engine/src/camera/`（camera-2d / camera-3d / camera-manager）；内置摄像机类型贡献见 `packages/engine/src/register.ts`。

## 坐标系约定

### 2D（正交）

- **世界坐标**：舞台中心为原点 `(0, 0)`，`+x` 向右、`+y` 向上，单位为舞台逻辑像素（`doc.settings.stageWidth/stageHeight` 对应的坐标系，默认 480×360）。
- **画布坐标**：左上原点、`+y` 向下（Canvas 2D 原生）。
- **rotation**：单位**度**，**逆时针为正**（世界空间中）。
- **zoom**：1 个世界单位 = `zoom` 个画布像素；`zoom 1` 即舞台原始比例。`zoom ≤ 0` 一律回退为 1（`Camera2D.fromProps` 防呆）。
- 装配到画布的变换顺序（`Camera2D.applyToCanvas`）：`translate(舞台中心)` → `scale(zoom, -zoom)`（y 翻转向上）→ `rotate(rotation)` → `translate(-camX, -camY)`。只改矩阵，不改其他画布状态。

### 3D

- **右手系**：`+X` 右、`+Y` 上、`+Z` 朝向观察者；相机 `yaw=0` 时看向 `-Z`。
- **yaw / pitch 单位为弧度**（`forwardOf(yaw, pitch)` 参数化）；`fov` 单位为**度**（与 `CameraProps.fov` 一致，投影矩阵内部转弧度）。
- 投影：`projection: 'perspective' | 'orthographic'`；正交时 `orthographicSize` 为**半高**（世界单位），可见高度 = 2 × orthoSize，宽度按 aspect 扩展。
- 视图矩阵 = `lookAt(eye, eye + forward, up)`；前向与 `+Y` 近似平行（|f.y| > 0.999）时换用 `+Z` 作为上向量，避免退化。
- 3D 没有独立的「z 轴旋转」：`CameraProps.rotation`（度）直接映射为 3D 的 **yaw**（度 → 弧度）。

## 跟随（follow）与边界（bounds）

2D 摄像机的 `props.followTarget`（场景节点 id）与 `props.followSmoothing` 驱动平滑跟随（`Camera2D.follow`）：

```
alpha = 1 − s^(dt·60)          // s = followSmoothing，dt 为毫秒换算秒
x' = x + (target.x − x)·alpha
```

- `smoothing = 0` → 硬跟随（每帧精确对准）；`smoothing = 1` → `alpha = 0` 永不到达。
- 该公式是标准指数平滑的**帧率无关**形式（60fps 基准）；平滑状态由 `CameraManager` 按摄像机节点 id 跨帧保序。
- 跟随目标解析为 `targets` 中 **id 匹配的非克隆 target**；目标未物化/已删除时回退属性视图。
- `bounds`（`{minX?, maxX?, minY?, maxY?}`）对**相机中心**做钳制（跟随计算之后）。
- 3D 跟随 v1 未实现（`view3DFor` 直接由 props 生成视图）。

## 多摄像机与画中画（PiP）

- 每个场景经 `doc.activeCameras[sceneId]` 指定**激活摄像机**。
- 场景后代中的**其余摄像机**（`CameraManager.collectCameras`，不进入嵌套场景）进入 `pip` 数组：渲染器在主画布右下角以 200×150 小视口（inset 16、间距 12）逐个呈现，画布放不下的 PiP 不画。
- PiP 视口使用 `UI_OVERLAY_VIEW` 坐标（见下），**不随主摄像机缩放**；3D 帧 v1 忽略 PiP（PiP 目前为 2D 视图语义）。
- 无激活摄像机时回退默认视图：2D 中心 `(0,0)` zoom 1；3D `eye [0,5,10]` 朝向原点（`DEFAULT_3D_VIEW`）。

## UI 层独立正交摄像机

`sceneType 'ui'` 的场景（说/想气泡覆盖层、PiP 视口等）使用**固定正交视图** `UI_OVERLAY_VIEW = { x: 0, y: 0, zoom: 1, rotation: 0 }` —— 不随主摄像机平移缩放。说/想气泡先经主摄像机把锚点换算到屏幕坐标，再以固定屏幕尺寸绘制。

## 摄像机作为场景节点

- `CameraNode = { type: 'camera', cameraType, props: CameraProps }`；`props` 含 `x/y/z/zoom/rotation/fov/near/far/orthographicSize/projection/followTarget/followSmoothing/bounds`（默认值见 core `DEFAULT_CAMERA_PROPS`：fov 60、near 0.1、far 1000、orthographicSize 360、followSmoothing 0.1）。
- 脚本可挂接在摄像机节点上（与对象同规则），由 `RuntimeTarget` 物化执行。
- 运行时视图**直接读文档 props**（`Camera2D.fromProps(cam.props)` / `Camera3D.fromProps`）。

### cameraType 贡献（自定义摄像机）

内置三个类型贡献（`registerEngine` 注册到统一注册表）：

| cameraType | 维度 | 投影 | 默认参数 |
|---|---|---|---|
| `camera-2d` | 2d | orthographic | zoom 1 |
| `camera-3d-perspective` | 3d | perspective | fov 60, near 0.1, far 1000 |
| `camera-3d-ortho` | 3d | orthographic | orthographicSize 10 |

模块可经 `cameraType` 贡献扩展自定义摄像机类型（编辑器类型下拉与默认参数由此提供）。注意：**运行时视图维度由场景的 `sceneType` 决定**（'2d' → view2d、'3d' → view3d、'ui' → UI_OVERLAY_VIEW），cameraType 贡献只影响编辑器 UI 与默认参数，不影响运行时维度选择。

## 3D 编辑态：轨道控制

module-3d 提供编辑态轨道控制（`packages/module-3d/src/orbit.ts`）：

- **左键拖动** = 环绕：yaw 持久化到 `props.rotation`（度）；pitch 因 `CameraProps` 无俯仰字段，存模块内每相机状态，渲染时经 `getOrbitPitch(cameraNodeId)` 叠加。
- **滚轮** = 距离（沿视线缩放 eye，写回 x/y/z；范围 0.05–2000）。
- **中键/右键** = 平移（eye 与环绕中心一起移动）。
- 舞台工具「3D 视角」（stageTool + 命令 `module-3d.toggle-orbit`）可开关；关闭时画布操作让位给 2D 编辑手势。

## 编辑器编辑方式与路线图

- **v1 现状 = 检查器数值编辑 + 3D 轨道拖拽**：检查器为摄像机节点渲染类型下拉（cameraType 贡献）与全部 `CameraProps` 字段（含跟随目标对象列表、平滑滑杆），经 `updateCameraProps` 写入文档并进撤销历史；3D 场景另有轨道拖拽（见上）。
- **画布 gizmo 拖拽已实现**：选中摄像机（未运行时）舞台叠加 SVG 手柄——中心十字拖动平移（世界增量经 screenToWorld 换算）、顶部手柄旋转（Shift 吸附 15°）、四角手柄缩放（距离比）、取景框虚线（非激活摄像机视角范围）、顶部徽标多摄像机循环切换、方向键微调（Shift=10）、拖动中 Esc 回滚。

## 已知差异（如实记录）

1. **积木写摄像机 v1 未闭环**：摄像机节点可挂脚本并运行（`RuntimeTarget` 物化），但核心积木（如「移到 x/y」）写的是 `TargetApi.x/y`（运行时值），渲染侧每帧读的是**文档 props**——运行时写入不回写文档，因此 v1 没有直接驱动摄像机的积木类（核心类库未提供 `ff.camera.*` 积木）。经积木控制画面需等后续「摄像机积木类」落地。
2. **3D 俯仰不入文档**：`CameraProps` 无 pitch 字段，轨道环绕的 pitch 只在编辑器会话内生效（模块内状态），yaw/eye 持久化。
3. **3D 跟随与 PiP**：v1 均未实现（见上文）。
