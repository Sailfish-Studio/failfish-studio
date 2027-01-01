# 积木类与类库规范

「积木类」= 类库中的类：类名、继承关系、成员积木（含类型签名）与执行逻辑。运行时类数据库是 core 的 `BlockClassRegistry`（`packages/core/src/blocks/registry.ts`）；类型契约见 `packages/core/src/blocks/types.ts`。编辑器调色板按类分组展示。

## 类定义

```ts
interface BlockClassDefinition {
  id: string;              // 全局类名（其他库可按名引用、继承），如 'ff.motion'
  label: string;           // 调色板分组名
  icon?: string;
  color?: string;          // 调色板/积木主色（hex）
  extends?: string;        // 单继承（不支持多重继承）；父类类名
  order?: number;          // 调色板排序（小在前，缺省 100）
  blocks: readonly BlockDefinition[];
}
```

- **类名全局注册**：id 全局唯一，冲突在注册时抛错；任何库/脚本/模板可按类名引用或继承。
- **单继承**：只允许一个 `extends`；继承链在注册时**展平**（根在前），子类按 opcode **覆写**父类成员。
- **定义与执行一起注册**（registry 强制校验，拒绝「只注册类不注册逻辑」）：
  - `reporter`/`boolean` 形状必须提供 `evaluate`；
  - `stack`/`c`/`cap`（非 hidden、非 `procedures_definition`）必须提供 `run`。
  - 自类内 opcode 不得重复；无 `extends` 的类，自有 opcode 不得与其他已注册类冲突。

### 跨包继承示例

`ff.motion2d`（lib-2d-essentials）继承核心 `ff.object`：

```ts
export const MOTION2D_BLOCKS: BlockClassDefinition = {
  id: 'ff.motion2d',
  label: '移动扩展',
  extends: 'ff.object',          // ← 跨包：核心「对象」类
  order: 65,
  blocks: [ /* 方向移动 / 滑行 / 边缘反弹 */ ],
};
```

注册后 `getResolved('ff.motion2d').blocks` 同时含父类（`ff.object.moveto` 等）与子类成员；`owners` 记录每个 opcode 的定义类。同仓库内的其他继承示例：`ff.looks.ext` ↢ `ff.looks`（库内继承，追加「说 N 秒」块）。

## 库间依赖与缺失处理

- 依赖其他类库时在类库清单 `depends` 中声明（module-registry 按依赖顺序解析，循环依赖拒绝）。
- **父类未注册时类挂起（pending）**：`registerClass` 发现 `extends` 的父类不在册，类暂存 pending，`missingClasses()` 返回可读提示（含缺失父类名与所属模块）；父类注册后**自动恢复**，恢复失败（如 opcode 冲突）重新挂起并记录真实原因。
- 调色板顶部显示「有 N 个积木类在等待依赖类库……安装对应类库后自动恢复」。
- 工程**引用了未安装类库的积木**时：运行时 opcode 解析失败进入 VM 的 `missingOpcodes`（每 opcode 警告一次），线程安静终止，界面标记「缺失积木」并提示安装——不崩溃、不静默丢弃。

## 类库来源与装载

- 来源只有三种：**内置**（`source: 'builtin'`，随宿主打包）、**用户本地文件**（`user-file`）、**用户自填远程地址**（`user-url`）。**没有白名单、不自动联网拉取任何列表**（见 [extensions-plugins.md](extensions-plugins.md) 的风险声明）。
- 内置静态类库经 `hub.registerBuiltinLibrary(manifest, classes)`（注册清单 + 类 + 标记 loaded）。
- **按需装载**：可选模块（module-*）声明 `load: 'lazy'`，宿主提供动态 import 入口，`hub.modules.load(id)` 懒加载（失败隔离，异常收敛为模块状态）；卸载 `hub.modules.unload(id)` 自动反注册其全部积木类与贡献。
- **项目模板自动装载清单**（`packages/editor/src/projects/templates.ts` 的 `PROJECT_TEMPLATES`）：

| 模板 | libraries | modules（声明写入 `doc.extensions`） |
|---|---|---|
| 2D 项目 | lib-2d-essentials、lib-math、lib-physics、lib-synth | （无） |
| 3D 项目 | lib-2d-essentials、lib-math、lib-physics、lib-synth | module-3d、module-shaders、module-animation |
| 空白项目 | （无） | （无） |

模板只写**声明**（ModuleRef，`version: '*'` 跟随内置版本）；真正装载由注册表与宿主完成。播放器侧（`packager/runtime-boot`）按 `doc.libraries/extensions/plugins` 声明懒加载内置可选模块。

## 核心积木清单（core-blocks，六个核心类）

### ff.event 事件（#f2b230，order 10）

| opcode | 形状 | spec |
|---|---|---|
| `ff.event.start` | hat | 当 ⚑ 运行被点击 |
| `ff.event.key` | hat | 当按下 %KEY 键 |
| `ff.event.broadcast` | hat | 当收到消息 %BROADCAST |
| `ff.event.broadcast.send` | stack | 广播 %BROADCAST |
| `ff.event.broadcast.wait` | stack | 广播 %BROADCAST 并等待 |

### ff.control 控制（#e5931a，order 20）

| opcode | 形状 | spec |
|---|---|---|
| `ff.control.wait` | stack | 等待 %SECONDS 秒 |
| `ff.control.repeat` | c | 重复 %TIMES 次 |
| `ff.control.repeat.until` | c | 重复直到 %CONDITION |
| `ff.control.forever` | c | 无限重复 |
| `ff.control.if` | c | 如果 %CONDITION 那么 |
| `ff.control.if.else` | c | 如果 %CONDITION 那么…否则 |
| `ff.control.stop` | cap | 停止 %STOP（全部/这个脚本/这个对象） |
| `ff.control.clone` | stack | 克隆 %TARGET |
| `ff.control.deleteclone` | cap | 删除这个克隆 |
| `ff.control.break` | stack | 跳出循环 |
| `ff.control.comment` | stack | 注释 %TEXT |

### ff.operator 运算（#59c059，order 30，全部为报告器/布尔）

| opcode | 形状 | spec |
|---|---|---|
| `ff.operator.add` | reporter | (%A + %B) |
| `ff.operator.sub` | reporter | (%A - %B) |
| `ff.operator.mul` | reporter | (%A × %B) |
| `ff.operator.div` | reporter | (%A ÷ %B) |
| `ff.operator.mod` | reporter | (%A mod %B)（向下取整取模，符号跟随除数） |
| `ff.operator.lt` | boolean | %A < %B |
| `ff.operator.gt` | boolean | %A > %B |
| `ff.operator.eq` | boolean | %A = %B |
| `ff.operator.and` | boolean | %A 与 %B |
| `ff.operator.or` | boolean | %A 或 %B |
| `ff.operator.not` | boolean | 非 %A |
| `ff.operator.random` | reporter | 在 %MIN 和 %MAX 之间的随机数 |
| `ff.operator.round` | reporter | 将 %X %MODE 取整（四舍五入/向上/向下） |
| `ff.operator.pi` | reporter | 圆周率 |
| `ff.operator.abs` | reporter | %X 的绝对值 |
| `ff.operator.square` | reporter | %X 的平方 |
| `ff.operator.sqrt` | reporter | %X 的平方根 |
| `ff.operator.sin` | reporter | sin %X |
| `ff.operator.cos` | reporter | cos %X |
| `ff.operator.tan` | reporter | tan %X |

### ff.variable 变量与列表（#ee7d16，order 40）

| opcode | 形状 | spec |
|---|---|---|
| `ff.variable.set` | stack | 将 %VAR 设为 %VALUE |
| `ff.variable.change` | stack | 将 %VAR 增加 %VALUE |
| `ff.variable.read` | reporter | %VAR |
| `ff.variable.list.add` | stack | %LIST 添加 %ITEM |
| `ff.variable.list.delete` | stack | 删除 %LIST 的第 %INDEX 项 |
| `ff.variable.list.insert` | stack | 把 %ITEM 插入到 %LIST 的第 %INDEX 项 |
| `ff.variable.list.replace` | stack | 把 %LIST 的第 %INDEX 项替换为 %ITEM |
| `ff.variable.list.item` | reporter | %LIST 的第 %INDEX 项 |
| `ff.variable.list.length` | reporter | %LIST 的长度 |
| `ff.variable.list.contains` | boolean | %LIST 包含 %ITEM ? |

### ff.object 对象（#3f79e8，order 50）

| opcode | 形状 | spec |
|---|---|---|
| `ff.object.moveto` | stack | 移到 x: %X y: %Y |
| `ff.object.changex` | stack | 将 x 增加 %DX |
| `ff.object.changey` | stack | 将 y 增加 %DY |
| `ff.object.xpos` | reporter | x 坐标 |
| `ff.object.ypos` | reporter | y 坐标 |
| `ff.object.rotateto` | stack | 旋转到 %DEG 度 |
| `ff.object.rotate` | stack | 旋转 %DEG 度 |
| `ff.object.rotation` | reporter | 旋转角度 |
| `ff.object.setsize` | stack | 设置大小为 %PCT % |
| `ff.object.size` | reporter | 大小 |
| `ff.object.show` | stack | 显示 |
| `ff.object.hide` | stack | 隐藏 |
| `ff.object.setparent` | stack | 设置父对象为 %TARGET（拒绝自引用与父链成环） |
| `ff.object.parentname` | reporter | 父对象名 |
| `ff.object.create` | stack | 创建 %TARGET 的实例 |
| `ff.object.delete` | cap | 删除实例 |

### ff.procedure 自定义（#ff6680，order 60）

| opcode | 形状 | spec |
|---|---|---|
| `procedures.define` | hat（hidden） | 定义 %PROC（mutation 携带 proccode/argNames/argIds/warp） |
| `procedures.call` | stack | 调用 %PROC（参数槽按 argId 命名） |
| `procedures.argument` | reporter（hidden） | 参数 %NAME（按参数名读当前调用帧） |
| `procedures.return` | cap | 返回 %VALUE |
| `procedures.return.void` | cap | 返回 |

## 示例类库方向

- **lib-math**（已内置）：向量（`ff.vector`：长度/点积/角度/归一化/插值）、数学扩展（`ff.math`：幂/对数/e/弧度角度互转/最大最小/限制）、柏林噪声（`ff.noise`：确定性种子噪声）、字符串与正则（`ff.string`：按码点长度/取字符/查位置/替换/分段/正则匹配取组）。
- **lib-2d-essentials**（已内置）：外观（说/想气泡、造型、特效、图层）、移动扩展（方向移动、按秒滑行、边缘反弹）、感知（按键/鼠标/计时器/日期时间/目标坐标）、声音、背景、外观·扩展。
- **lib-physics**（已内置）：物理（`ff.physics`：物理开关、设置/改变 x/y 速度、重力/反弹/摩擦、速度/位置报告器、开启物理/已落地/碰到谓词、等待落地/碰到；状态经 `phys:` effects 桥，宿主帧循环逐帧积分）。
- **lib-synth**（已内置）：合成器（`ff.synth`：播放音符/音调/和弦、设定节奏/波形、音名转频率、预设音效；发声经 `synth` 服务 → AudioEngine.playTone）。
- 路线方向：3D 对象积木（module-3d 的 `ff.object3d`：网格移动/旋转/缩放、灯光强度/颜色）、着色器积木（module-shaders 的 `ff.shader`：后处理启停/强度）、动画积木（module-animation 的 `ff.animation`：播放/等待/状态机/信号），以及物理、音效等类库方向。

## 教程：写一个最小类库

一个用户类库 = 一个 JS 模块（本地文件或自填 URL，经 [extensions-plugins.md](extensions-plugins.md) 的加载入口装载），需导出 `manifest` 与 `register`：

```js
// my-lib.js —— 最小类库（结构校验要求的最小集）
export const manifest = {
  id: 'my-lib',                 // 模块 id（全局唯一）
  name: '我的类库',
  version: '1.0.0',
  layer: 'library',             // 'library' | 'module' | 'plugin'
  depends: [],                  // 依赖的其他类库 id
  description: '一个示例',
  // permissions: ['audio'],     // 可选：network/storage/clipboard/audio/gpu/notifications
};

export function register({ hub, manifest }) {
  hub.registerUserLibrary(manifest, [
    {
      id: 'demo.math',          // 类名（全局注册，可被继承）
      label: '示例·数学',
      color: '#4cbfe6',
      order: 90,
      blocks: [
        {
          opcode: 'demo.math.double',       // 全局唯一 opcode
          shape: 'reporter',
          spec: '%X 的两倍',                 // %NAME 为输入占位，与 inputs 键一致
          inputs: { X: { name: 'X', type: 'number', default: 1 } },
          evaluate: (ctx) => Number(ctx.args.X) * 2,   // 报告器必须提供 evaluate
        },
        {
          opcode: 'demo.math.spin',
          shape: 'stack',
          spec: '旋转 %DEG 度',
          inputs: { DEG: { name: 'DEG', type: 'angle', default: 15 } },
          run: (ctx) => { ctx.target.rotation += Number(ctx.args.DEG); },  // 执行块必须提供 run
        },
      ],
    },
  ]);
}
```

要点：

1. **module 结构**：`manifest`（id/name/version/layer 必填，结构校验失败给出可读中文错误）+ `register({ hub, manifest })`（加载器已解析清单后调用；来源/origin 由宿主盖章补全，模块自身声明不生效）。
2. **register 协议**：在 register 内调用 `hub.registerUserLibrary(manifest, classes)`（layer 'library'）或经 `hub.modules` 挂贡献（面板/命令等，layer 'module'/'plugin'）；未注册任何内容会返回结构错误。同名模块重复装载需先卸载。
3. **registerUi 协议**（仅带 .tsx 面板的可选模块，layer 'module'）：宿主在 `register()` 之后补调 `registerUi(register, ctx)`——`register` 是 ui 的 `registerPanelComponent` 同形回调（面板组件 id → 加载器），`ctx` 注入编辑器能力面 `{ useProjectStore, useUiStore, commandRegistry }`（结构兼容的最小面，module 层不 import editor 的分层约束由宿主注入解决）。module-3d 的 `edit.scene3d` 面板即此协议。
4. **积木执行协议**：`run(ctx)` 返回 `void`（立即下一块）/ `Promise`（挂起，完成后继续）/ `Generator`（`yield` = 协作式暂停到下一帧，C 型子栈经 `yield* ctx.runBranch(i)`）；`evaluate(ctx)` 返回值或 Promise。`ctx` 提供 `vm`（VMFacade）、`target`（TargetApi）、`args`、`block`、`script`、`thread`（过程参数等）。类库拿不到引擎服务时安全 no-op。
5. 本地开发提示：直接拖入前可在「扩展与插件」对话框查看加载前元信息与来源标识（内网地址会如实标注）。

## 已知差异（如实记录）

1. **列表枚举索引缺陷**：`ff.variable.list.*` 的 `%INDEX` 枚举输入（options「第 1 项/最后一项/全部」）带 `default`，sequencer 的 `applyInputDefaults` 会把枚举默认值注入 `args.INDEX`，`resolveListIndex` 先按数字字面量解析 → 枚举标签被解释为 NaN → 列表项**替换/插入/删除/读取对枚举选择 no-op**（数字字面量索引路径正常）。已在 `packages/core/test/vm.spec.ts` 以「已知缺陷」用例钉住，待修复。
2. 3D 模块积木（`ff.object3d`）对 mesh/light 的运行时写入走 `target.effects` 命名空间（`3d:mesh:*` / `3d:light:*` 桥），不直接改节点 props——这是 v1 约定而非缺陷，见 `packages/module-3d/src/blocks.ts` 文件头。
