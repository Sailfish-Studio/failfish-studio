# 工程格式（ProjectDoc）

工程 = 一个文件夹：类型化项目清单 + 场景树 + 对象/脚本/造型/声音/动画/摄像机/材质与着色器/素材 + 扩展与插件声明 + 导出预设 + 设置。类型定义即 schema（`packages/core/src/project/model.ts`），运行时校验见 `core/src/project/validate.ts`（错误码稳定，如 `node.cycle`、`script.dangling-ref`、`variable.cloud-name`）。

## 顶层结构

```ts
interface ProjectDoc {
  formatVersion: 1;
  id: string; name: string; description: string;
  kind: '2d' | '3d' | 'blank';          // 建档模板类型；项目不锁死类型，2D/3D 场景可共存
  nodes: Record<NodeId, ProjectNode>;   // 扁平节点表（场景树）
  rootScenes: NodeId[];
  entrySceneId: NodeId | null;
  activeCameras: Record<sceneId, cameraNodeId>;
  variables: Variable[];                // 全局变量（cloud: true 时名必须以 ☁ 开头）
  lists: ListVariable[]; broadcasts: Broadcast[];
  assets: Record<AssetId, AssetEntry>;   // image/audio/model/font/json（内存中含字节）
  shaders: Record<id, ShaderAsset>;      // GLSL/WGSL 源码 + 参数
  materials: Record<id, MaterialAsset>; // 引用 shader + uniforms + 纹理槽 + 变体
  animations: Record<id, AnimationAsset>;// 由骨骼动画模块按 format 校验
  libraries / extensions / plugins: ModuleRef[];  // 类库与扩展声明（来源 builtin/user-file/user-url）
  exportPresets: ExportPreset[]; settings: ProjectSettings;
}
```

## 场景树

- 节点扁平存储（`nodes` + `parentId` + 容器节点的 `order` 数组），可 diff、可版本化。
- 节点类型：`scene`（sceneType '2d'|'3d'|'ui'，同一工程可混用）、`group`、`object`（变换/造型/层级）、`camera`、以及模块注册的**自定义节点**（`type: string` + `props`，按 NodeTypeContribution 的 PropSchema 解释，如 module-3d 的 mesh/light）。
- 场景可嵌套（场景作为节点挂接）、可实例化（同一子树多处以 group 引用）。
- 场景切换与嵌套渲染由引擎统一处理；2D/3D 混用时 UI 层用独立正交摄像机（`engine` 的 `UI_OVERLAY_VIEW`），不与被摄场景共用摄像机。
- 摄像机是场景节点：位置/缩放/旋转（2D）、FOV/近远裁剪面/投影模式（3D）、跟随目标 + 平滑 + 边界；类型经 `cameraType` 贡献可扩展。

## 脚本（积木）

```ts
interface Script { id; x; y; top: BlockId | null; blocks: Record<BlockId, Block> }
interface Block {
  id; opcode;                 // 全局 opcode → 积木类解析
  inputs:  Record<socket, BlockId | null>;  // 输入槽 → 报告器/布尔子积木
  fields:  Record<name, string>;             // 枚举/变量 id/广播 id/键名
  literals: Record<name, Value>;             // 字面量输入值
  branches:(BlockId | null)[];               // C 型积木子栈
  next: BlockId | null;                      // 顺序链
  mutation?: ProcedureMutation;              // 自定义积木定义/调用
}
```

- 脚本挂在任意节点上（场景/对象/摄像机都可带脚本）。
- 所有编辑经 `core/src/project/mutations.ts` 的纯函数变更集（同一套语义：拖拽拆链/插链/入槽/删除保留后继链），配合快照历史栈做统一撤销/重做。
- 积木缺失：工程引用了未安装类库的积木类时，`BlockClassRegistry` 将类挂起（`missingClasses()`），运行时 opcode 解析失败进入 `missingOpcodes`，界面标记「缺失积木」并提示安装对应类库，不崩溃、不静默丢弃。

## 持久化与资源包

- 编辑器本地：OPFS（`failfish-projects/<id>/`：project.json + assets/<assetId> + thumb.png），OPFS 不可用回退 IndexedDB。
- 交换/导出：`.ffpack`（`core/src/pack/pack.ts`）——`format: 'failfish-pack'` 单 JSON，字节资产 base64，结构与 schema 校验（`parsePack` 的 issues 为可读中文）。
- 工程可版本化、可 diff（扁平 map + 稳定 id）。

## 语义保证

- formatVersion 当前为 1；不兼容变更必须升版本并写迁移说明。
- 同一运行时语义贯穿编辑器与导出产物（HTML/桌面/移动端共用 `packager/runtime-boot`，见 [export.md](export.md)）。
