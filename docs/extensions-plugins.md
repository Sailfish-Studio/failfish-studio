# 扩展与插件（第三方风险必读）

「扩展 / 插件 / 类库」统一走 **用户来源模块加载**（`packages/editor/src/loading/module-sources.ts`）。装载入口是「扩展与插件」对话框（设置 → 扩展与插件，`apps/editor/src/panels/ExtensionsDialog.tsx`）。

> ⚠️ **第三方风险声明**：扩展与插件由用户自行提供（本地文件或自填远程地址）。本项目**不保证其安全**——动态 import 用户代码在浏览器中**没有沙箱**，**加载即执行**；只做结构校验与错误隔离，不承诺任何安全边界。**使用第三方模块的风险由用户自行承担。** 只从你信任的作者处装载模块。

## 来源

仅两种用户来源，**没有白名单、不自动联网拉取任何列表**：

- **本地文件**：`loadModuleFromFile(hub, file)`（读取文本 → blob URL 动态 import）。
- **自填远程地址**：`loadModuleFromUrl(hub, url)`（仅 http(s)，`fetch credentials: 'omit'`；内网地址格式允许加载，但来源会如实标注「来源为内网地址」）。

内置模块（`source: 'builtin'`）随宿主打包，不经此通道。

## 加载前元信息与来源标识

- 加载前用 `describeModule(manifest)` 展示模块名、版本、来源（builtin/user-file/user-url）、origin（文件名或 URL）与描述；内网来源在描述中注明。
- 完整清单（id/name/version/layer/depends/permissions/description）经结构校验后才装载；来源与 origin 由**宿主盖章**补全——模块自身声明的 source/origin 不生效。

## 结构校验与错误隔离

装载管线（`loadFromText`）每一步失败都收敛为可读中文错误，只影响该模块自身：

1. 廉价预检：源码必须声明 `register` 导出（正则 `declaresRegister`）。
2. blob URL 动态 import → `register` 必须是函数。
3. `manifest` 结构校验（id/name/version 非空字符串；`layer` ∈ library/module/plugin；`depends` 字符串数组；`permissions` 过滤为已知权限）。
4. 模块 id 已注册 → 拒绝（如需更新请先卸载旧模块）。
5. 调用 `register({ hub, manifest })`；抛错 → 「模块 register 执行失败」。
6. register 完成但未在注册表注册任何内容 → 结构错误（应调用 `hub.registerUserLibrary(...)` 或 `hub.modules.register(...)`）。
7. 类库注册中途失败（如 opcode 冲突）→ `registerUserLibrary` **整体回滚**，不影响已有状态。

可选模块/插件的加载、抛错、崩溃只影响自身：`ModuleRegistry.load` 全捕获，异常上报为模块状态；核心不因可选模块缺失而报错（AGENTS.md「失败隔离」）。

## 插件 API 面

插件作者唯一公开入口是 **`@failfish-studio/plugin-api`**（纯类型门面，无实现逻辑）：

- 类型重导出：`BlockClassDefinition / BlockDefinition / BlockContext / TargetApi / VMFacade / ProjectDoc / ProjectNode / Value / Script / Block`，以及 `RegistryHub / ModuleManifest / Contribution`。
- `PluginContext = { hub: RegistryHub; manifest: ModuleManifest }`——register 调用时获得。
- `FailfishModule = { register(ctx): void | Promise<void>; dispose?(): void | Promise<void> }`——用户模块需导出的形状。
- 依赖图规则：`plugins/*` 只允许依赖 `@failfish-studio/plugin-api`（CI 强制）。

### register 协议

```js
export const manifest = { id, name, version, layer: 'plugin'|'module'|'library',
                          depends?: string[], description?, permissions? };
export function register(ctx) {
  // ctx.hub：统一注册表 —— 一切能力经由此挂载
  ctx.hub.modules.addContribution({ kind: 'command', id, module, title, handler, ... });  // 命令/面板/菜单等
  ctx.hub.registerUserLibrary({ ...ctx.manifest, layer: 'library' }, classes);           // 积木类
}
export function dispose() { /* 可选：hub 卸载时自动清理贡献与积木类，这里留钩子 */ }
```

贡献类型（`core/src/registry/manifest.ts`）：panel / command / menuItem / toolbarItem / setting / nodeType / cameraType / exporter / resourceType / stageTool。

### registerUi 协议（带面板的可选模块）

module 层不能 import editor（分层约束），带 .tsx 面板的模块由宿主在 `register()` 之后补调 `registerUi(register, ctx)`：`register` 为面板组件注册回调（组件 id → 加载器），`ctx` 注入 `{ useProjectStore, useUiStore, commandRegistry }`（结构兼容的最小编辑器能力面）。module-3d 的 `edit.scene3d` 面板即此协议（详见 [block-classes.md](block-classes.md) 教程）。

## 示例插件 walkthrough

`plugins/example-plugin/src/index.ts`（默认不安装、不启用、不联网）：

1. `manifest`：id `example-plugin`、layer `plugin`、无依赖无权限。
2. `register(ctx)`：
   - `ctx.hub.modules.addContribution({ kind: 'command', id: 'demo.greet', module, title: '示例：向舞台问好', shortcut: 'Ctrl+Shift+H', handler })` —— 命令出现在命令面板并可绑定快捷键；
   - `ctx.hub.registerUserLibrary({ ...ctx.manifest, layer: 'library' }, GREETING_CLASSES)` —— 注册 `demo.greeting` 积木类（成员 `demo.say.hello`：「向舞台问好」，执行写 `ctx.target.say` 气泡）。
3. `dispose()`：hub 卸载自动清理贡献与积木类（失败隔离），函数留作钩子示例。

装载方式：在「扩展与插件」对话框选择该插件的 JS 文件（本地）或填写其 URL；卸载经同一对话框，卸载后贡献与积木类自动同步移除。

## 与类库系统的关系

- **类库 = 积木类**（layer `library`）：提供可拼接的积木与执行逻辑（[block-classes.md](block-classes.md)）。
- **扩展 / 插件 = 可挂面板、命令等贡献的模块**（layer `module` / `plugin`）：可以顺带注册积木类（经 `registerUserLibrary`），也可以只贡献命令/面板/节点类型等。
- 三者共用同一装载通道与统一注册表；区别只在 layer 与贡献内容。

## 已知差异（如实记录）

1. 插件当前无「禁用但保留」的持久化列表——工程文档的 `plugins` 声明只是记录（`ModuleRef`），宿主未在启动时按声明自动重装用户插件；重装需用户再次手动装载。
2. 结构校验是**廉价预检 + 运行期形状校验**，不是完整性/安全性审计；`permissions` 字段为声明性质（展示用），v1 没有运行时权限强制。
