/**
 * 启动期注册表组装（apps/editor 壳层）。
 *
 * Hub 单例来自 src/services/hub.ts（面板/运行时代码共用的唯一 RegistryHub 来源，
 * 其内部已幂等注册 core-blocks 与 engine）。本文件在其上补齐壳层装配：
 * 四个内置类库（lib-2d-essentials / lib-math / lib-physics / lib-synth）→
 * 可选模块懒加载入口 → 命令贡献同步。
 *
 * core 的 editor 包没有导出 getHub（见 packages/editor/src/index.ts），
 * app 层统一注册表因此以 services/hub.ts 的单例为准。
 */
import type { LoadableModule } from '@failfish-studio/core';
import { syncCommandContributions, commandRegistry, useProjectStore, useUiStore } from '@failfish-studio/editor';
import { registerLibrary as register2dEssentials } from '@failfish-studio/lib-2d-essentials';
import { registerLibrary as registerMath } from '@failfish-studio/lib-math';
import { registerLibrary as registerPhysics } from '@failfish-studio/lib-physics';
import { registerLibrary as registerSynth } from '@failfish-studio/lib-synth';
import { registerPanelComponent } from '@failfish-studio/ui';
import { getHub } from '../services/hub';

/**
 * 懒加载入口映射（静态 import() 保持 Vite 可分析，按需分包）。
 * module-* 为可选模块：加载失败只影响自身（ModuleRegistry.load 全捕获）。
 *
 * 每个入口在模块 register() 之外补调 registerUi()：可选模块自带的 .tsx 面板
 * 经 apps 注入 ModuleUiContext（editor 公开 hooks + 命令中心）注册进面板宿主。
 */
const MODULE_UI_CONTEXT = {
  useProjectStore,
  useUiStore,
  commandRegistry,
} as const;

/** 模块真实形状：register 收 {hub}（模块协议），registerUi 收 (register, ModuleUiContext) */
interface ModuleShape {
  register?: (ctx: { hub: import('@failfish-studio/core').RegistryHub }) => void | Promise<void>;
  dispose?: () => void | Promise<void>;
  registerUi?: (
    register: typeof registerPanelComponent,
    ctx: { useProjectStore: unknown; useUiStore: unknown; commandRegistry: unknown },
  ) => void;
}

function withModuleUi(id: string, load: () => Promise<unknown>): () => Promise<LoadableModule> {
  return async () => {
    const mod = (await load()) as Partial<ModuleShape>;
    const originalRegister = mod.register;
    const registerUi = mod.registerUi;
    const adapted: LoadableModule = {
      register: originalRegister
        ? async () => {
            // 模块协议：register({hub})；hub 取本 app 的唯一注册表单例
            await originalRegister({ hub: getHub() });
            if (registerUi) {
              try {
                registerUi(registerPanelComponent, MODULE_UI_CONTEXT);
              } catch (err) {
                // 面板注册失败只影响该模块自身 UI，不拖垮加载
                console.error(`[boot] 模块 ${id} 面板注册失败（已隔离）`, err);
              }
            }
          }
        : undefined,
      dispose: mod.dispose,
    };
    return adapted;
  };
}

const LAZY_ENTRIES: Readonly<Record<string, () => Promise<LoadableModule>>> = {
  'module-3d': withModuleUi('module-3d', () => import('@failfish-studio/module-3d')),
  'module-shaders': withModuleUi('module-shaders', () => import('@failfish-studio/module-shaders')),
  'module-animation': withModuleUi('module-animation', () => import('@failfish-studio/module-animation')),
};

/**
 * 懒加载模块的占位清单：ModuleRegistry.load 需要 manifest 先注册；真正加载时
 * 模块自身的 register() 幂等跳过重复注册并挂上完整清单信息/贡献。
 */
const LAZY_MANIFESTS: ReadonlyArray<import('@failfish-studio/core').ModuleManifest> = [
  { id: 'module-3d', name: '3D', version: '0.1.0', layer: 'module', depends: [], optional: true, permissions: ['gpu'], load: 'lazy', source: 'builtin', description: '3D 场景：WebGL2 渲染、网格/灯光节点、轨道控制' },
  { id: 'module-shaders', name: '材质与着色器', version: '0.1.0', layer: 'module', depends: [], optional: true, permissions: ['gpu'], load: 'lazy', source: 'builtin', description: '着色器编辑与编译、材质、后处理链' },
  { id: 'module-animation', name: '骨骼动画', version: '0.1.0', layer: 'module', depends: [], optional: true, permissions: [], load: 'lazy', source: 'builtin', description: '2D 骨骼动画：骨架、时间线、状态机' },
];

let booted = false;

/**
 * 壳层装配（幂等）：类库 + 懒加载入口 + 命令贡献同步。
 * core-blocks / engine 由 services/hub.getHub() 自注册。
 */
export function bootModules(): ReturnType<typeof getHub> {
  const hub = getHub();
  if (booted) return hub;
  booted = true;
  // 内置类库（lib-*；stub 时期注册 0 个类，不报错）
  register2dEssentials(hub);
  registerMath(hub);
  registerPhysics(hub);
  registerSynth(hub);
  // 可选模块的懒加载入口 + 占位清单
  hub.modules.setEntryResolver((id) => LAZY_ENTRIES[id]);
  for (const manifest of LAZY_MANIFESTS) {
    if (!hub.modules.has(manifest.id)) hub.modules.register(manifest);
  }
  // 命令贡献 → 命令中心（contribution:changed 事件驱动增删同步）。
  // 返回的反同步函数在壳层生命周期内用不到（注册表与应用同生共死），有意忽略。
  void syncCommandContributions(hub);
  return hub;
}

/** 启动后的注册表单例；未启动时兜底触发装配。 */
export function getBootHub(): ReturnType<typeof getHub> {
  return bootModules();
}
