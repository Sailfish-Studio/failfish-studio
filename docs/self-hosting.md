# 自托管部署

failfish Studio 是**纯静态应用**：任何静态文件服务器 / CDN 都能承载，无后端、无账号系统。

## 纯静态部署

编辑器、播放器与导出宿主都是 Vite 构建的静态产物，不需要 Node/Bun 运行时、数据库或任何服务端逻辑：

```bash
bun install
bun run build
```

产物目录：

| 目录 | 应用 | 说明 |
|---|---|---|
| `apps/editor/dist` | 编辑器 | 部署到任意静态根路径即可（默认路径，无路由） |
| `apps/player/dist` | 独立播放器 | IIFE 单文件 `ff-player.js` + 提示页；体积优先（详见 [export.md](export.md) 预算表） |
| `apps/export-host/dist` | 导出宿主 | 最小静态壳：选择/拖入 `.ffpack` 或导出 zip 即可运行（复用同一 runtime-boot） |

示例（nginx）：

```nginx
server {
  listen 443 ssl http2;
  server_name failfish.example.org;
  root /srv/failfish/editor;          # 指向 apps/editor/dist

  # 单页应用：全部路径回落到 index.html
  location / {
    try_files $uri $uri/ /index.html;
  }

  # 静态资源带指纹：长缓存
  location /assets/ {
    add_header Cache-Control "public, max-age=31536000, immutable";
  }

  # Service Worker 与 manifest：不可长缓存（更新检测依赖它们）
  location = /sw.js { add_header Cache-Control "no-cache"; }
  location = /manifest.webmanifest { add_header Cache-Control "no-cache"; }
}

# 同站托管播放器 / 导出宿主
server {
  listen 443 ssl http2;
  server_name player.failfish.example.org;
  root /srv/failfish/player;
  location / { try_files $uri $uri/ /index.html; }
}
```

任意静态托管（GitHub Pages、Netlify、对象存储 + CDN 等）同理：整目录上传、`try_files` 风格的 SPA 回落、带指纹资源长缓存、`sw.js` 不缓存。编辑器入口不依赖 URL 路径（无路由参数），根路径即可。

## 无后端 / 无账号

- 项目数据全部存浏览器本地：**OPFS** `failfish-projects/<id>/`（project.json + assets/ + thumb.png），OPFS 不可用回退 IndexedDB；设置存 localStorage。没有任何账号、同步或服务端 API。
- 工程交换走 `.ffpack` 文件导入导出（[export.md](export.md)）。

## 外部依赖声明

默认配置下唯一的外部网络端点是**云变量服务器**（`wss://clouddata.turbowarp.org`，可配置；仅当项目使用 `☁` 变量且连接云服务器时发起，见 [cloud-variables.md](cloud-variables.md)）。此外产品默认不发起任何网络请求；用户自填的远程扩展/插件/类库/模板地址由用户自行提供（无白名单，见 [extensions-plugins.md](extensions-plugins.md)）。

## 自定义模板源（自托管 URL）

导出模板可从用户自填 URL 导入（`importTemplateFromUrl`，http(s)、`credentials: 'omit'`，sha256 逐文件校验）。自托管模板分发只需：

1. 把模板 zip（template.json + 宿主/资源文件，见 [export.md](export.md) 模板系统）放到任意静态地址；
2. 用户在导出界面填入该 URL 导入；校验和/版本随模板清单自带。

没有官方模板仓库或自动更新列表——模板永远来自用户显式提供的地址（与「无白名单、不自动联网」边界一致）。

## PWA 注意事项

- Service Worker 仅在 **https 或 localhost** 注册（`registerServiceWorker` 的环境判定）；HTTP 部署的站点 PWA 与离线缓存不生效，但应用功能不受影响。
- 更新策略：app shell cache-first + 静态资源 stale-while-revalidate，`controllerchange` 后提示刷新（见 [mobile.md](mobile.md) PWA 节）。
- iOS：Safari 的添加到主屏幕走 manifest + 提示文案，无 beforeinstallprompt。

## 已知差异（如实记录）

1. `apps/editor/dist` 首次部署前需自行生成 `manifest.webmanifest` 依赖的图标（public/ 已带 icon.svg）。
2. 仓库品牌域名为占位 `failfish-studio.github.io`（分叉迁移的占位域名，上线前需替换为自有域名，见 [forks-migration.md](forks-migration.md) 待办）。
