# 仓库迁移报告（TurboWarp → failfish-Studio）

执行日期：2026-12-26。迁移脚本：`tools/rebrand-fork.ts`（幂等，可重跑）。

## 分叉仓库（8 个）

| 仓库 | 上游 | 迁移提交 | origin（唯一上游） |
|---|---|---|---|
| scratch-vm | github.com/TurboWarp/scratch-vm | 18b6edf + 作用域提交 | https://github.com/Sailfish-Studio/scratch-vm.git |
| scratch-gui | github.com/TurboWarp/scratch-gui | ba7b391 + 作用域提交 | https://github.com/Sailfish-Studio/scratch-gui.git |
| scratch-render | github.com/TurboWarp/scratch-render | e097150 + 作用域提交 | https://github.com/Sailfish-Studio/scratch-render.git |
| scratch-blocks | github.com/TurboWarp/scratch-blocks | e3a3689 + 作用域提交 | https://github.com/Sailfish-Studio/scratch-blocks.git |
| scratch-paint | github.com/TurboWarp/scratch-paint | 28bedaa + 作用域提交 | https://github.com/Sailfish-Studio/scratch-paint.git |
| scratch-audio | github.com/TurboWarp/scratch-audio | 3396476 + 作用域提交 | https://github.com/Sailfish-Studio/scratch-audio.git |
| scratch-storage | github.com/TurboWarp/scratch-storage | c007d1c + 作用域提交 | https://github.com/Sailfish-Studio/scratch-storage.git |
| packager | github.com/TurboWarp/packager | 947aa73 + 作用域提交 | https://github.com/Sailfish-Studio/packager.git |

forks 位于 monorepo 之外（`../forks/<name>`），各为独立 git 仓库；分叉后以 failfish-Studio 下仓库为唯一上游，TurboWarp 官方远程已移除，不向官方发起 PR。

## 迁移内容

1. **包标识**：`package.json` 的 `name` 全部改为 `@failfish-studio/<name>`；`repository/bugs/homepage` 改指 failfish-Studio。
2. **npm 作用域**：源码与依赖中的 `@turbowarp/*` 全部改为 `@failfish-studio/*`（其中 scratch-storage/scratch-render 等对应本组织分叉；`@failfish-studio/json`、`@failfish-studio/scratch-svg-renderer`、`@failfish-studio/scratch-render-fonts` 为上游小工具包，如需在 fork 内构建再另行分叉——当前 monorepo 产品不依赖它们）。
3. **品牌与域名**：`TurboWarp` → `failfish Studio`；`turbowarp.org` / `docs.turbowarp.org` / `api.turbowarp.org` → `failfish-studio.github.io` 占位域名（**上线前替换为自有域名**，全局搜索 `failfish-studio.github.io` 即可）。官方社区入口、作品广场链接、更新检查地址（api.turbowarp.org）与遥测端点因此全部指向占位地址而失效——不自动联网拉取任何列表。
4. **云变量（保留项）**：`wss://clouddata.turbowarp.org` 及相关代码路径未改动，继续使用 TurboWarp 云变量服务器（见 `packages/core/src/cloud/cloud-client.ts`，可配置）。
5. **版权与许可（保留项）**：所有 LICENSE / NOTICE / COPYING 文件未改动；版权行（含上游作者署名）逐行跳过未替换。上游 AGPL/MIT 许可继续随代码分发。
6. **git 远程**：`origin` → `https://github.com/Sailfish-Studio/<name>.git`；未保留任何指向 TurboWarp 官方的远程。

## 与新 monorepo 的关系

- 本 monorepo（`failfish-studio/`）是**新产品源**：全量 TS/TSX 重写、放弃 SB3 兼容、按 core/engine/editor/ui/apps/plugins 分层。forks 是迁移基线与语义参考（积木执行语义、云变量协议等），其代码不会被 monorepo 直接引用。
- packager 分叉仅作历史参考；**导出与打包管线按新架构全量重写**（`packages/packager`），不复用 TurboWarp 打包器，禁止 Electron 式整包浏览器打包。

## 推送结果（已执行，2026-12-26）

GitHub 组织为 **Sailfish-Studio**（github.com/Sailfish-Studio）：
1. 组织内原有 28 个旧仓库（sailfish-* 上一轮尝试）已全部删除；
2. 8 个分叉仓库 + monorepo `failfish-studio`（主仓库）已创建并推送（私有，可随时切公开）；scratch-* 推送 develop 分支、packager 推送 master、monorepo 推送 main；
3. 推送前已 `git fetch --unshallow` 恢复完整历史（临时挂回 TurboWarp 源补全后移除，origin 仍唯一指向本组织）；
4. monorepo 历史曾误入两个 core 转储（各 1GB），已 `git filter-branch` 重写移除并 gc（现 .git ≈ 800KB）；
5. 上线前仍需全局替换 `failfish-studio.github.io` 占位域名为自有域名。
