/**
 * 示例插件：演示通过 @failfish-studio/plugin-api 的公开 API 接入编辑器。
 * 本插件默认不安装、不启用、不联网；仅本地注册一个「问候」命令与两个积木类。
 */
import type { FailfishModule, PluginContext } from '@failfish-studio/plugin-api';
import type { BlockClassDefinition } from '@failfish-studio/plugin-api';

const GREETING_CLASSES: readonly BlockClassDefinition[] = [
  {
    id: 'demo.greeting',
    label: '示例·问候',
    color: '#4cbfe6',
    order: 90,
    blocks: [
      {
        opcode: 'demo.say.hello',
        shape: 'stack',
        spec: '向舞台问好',
        run: (ctx) => {
          ctx.target.say = { text: '你好，世界！', kind: 'say' };
        },
      },
    ],
  },
];

export const manifest = {
  id: 'example-plugin',
  name: '示例插件',
  version: '0.1.0',
  layer: 'plugin',
  depends: [],
  optional: true,
  permissions: [],
  load: 'static',
  source: 'user-file',
  description: 'failfish Studio 示例插件：一个命令 + 一个积木类。不联网。',
} as const;

export function register(ctx: PluginContext): void {
  // 命令：出现在命令面板，可绑定快捷键
  ctx.hub.modules.addContribution({
    kind: 'command',
    id: 'demo.greet',
    module: ctx.manifest.id,
    title: '示例：向舞台问好',
    shortcut: 'Ctrl+Shift+H',
    handler: () => {
      console.log('[example-plugin] 问候命令被触发');
    },
    order: 500,
  });

  // 积木类：注册进运行时类数据库
  ctx.hub.registerUserLibrary(
    { ...ctx.manifest, layer: 'library', source: 'user-file' },
    GREETING_CLASSES,
  );
}

export function dispose(): void {
  // 卸载由 hub 自动清理贡献与积木类（失败隔离），这里留作钩子示例
}

// 满足 FailfishModule 形状
const module: FailfishModule = { register, dispose };
export default module;
