/**
 * 导出运行时引导（runtime-boot）。
 *
 * HTML 导出（内嵌播放器 IIFE）与桌面 / 移动宿主（apps/export-host 及未来的原生壳）
 * 共用同一份运行时：本模块被 apps/player 的入口静态引入打包，也被宿主直接调用——
 * 「三条导出路径共用同一运行时」的落点。
 *
 * 职责（对齐 apps/player/src/main.ts 的启动序列）：
 *   解析资源包（parsePack → packToDoc，可读中文错误页）→ 注册表（引擎 + 核心积木 +
 *   内置类库）→ 声明的可选模块懒加载（失败隔离，继续 2D）→ VM + 音频/舞台/合成器/
 *   物理服务（'synth' 桥 AudioEngine.playTone；'physics' 帧循环逐目标积分）→
 *   全屏 letterbox 舞台 + 输入（键盘 → vm.setKeyPressed）→ SceneRuntime 启动 +
 *   绿旗自动启动 → 全屏按钮 / 错误边界（window.onerror 横幅，不白屏）。
 *
 * 着色器语义：导出不预编译锁死——运行时按后端编译（WebGPU→WGSL / WebGL→GLSL）；
 * 预留 window.FailfishPlayer.reloadShader(id) 钩子，由 module-shaders 接管时挂接。
 */
import {
  CORE_BLOCK_CLASSES,
  CORE_BLOCKS_MANIFEST,
  RegistryHub,
  VirtualMachine,
  isSceneNode,
  packToDoc,
  parsePack,
  type LoadableModule,
  type ModuleManifest,
  type ProjectDoc,
} from '@failfish-studio/core';
import { AudioEngine, InputTracker, SceneRuntime, registerEngine } from '@failfish-studio/engine';
import { registerLibrary as register2dEssentialsLibrary } from '@failfish-studio/lib-2d-essentials';
import { registerLibrary as registerMathLibrary } from '@failfish-studio/lib-math';
import { PhysicsService, registerLibrary as registerPhysicsLibrary } from '@failfish-studio/lib-physics';
import { registerLibrary as registerSynthLibrary } from '@failfish-studio/lib-synth';
import type { SynthService } from '@failfish-studio/lib-synth';

// ---------- 全局约定 ----------

/** 播放器全局对象（导出 HTML 与宿主页共用；reloadShader 为预留钩子） */
export interface FailfishPlayerGlobal {
  /** 就地启动播放器（el 缺省 document.body；自动发现资源包来源） */
  boot(el?: HTMLElement | string): Promise<void>;
  /**
   * 预留：运行时重载着色器（module-shaders 接管时挂接）。
   * 着色器在运行时按后端编译（WebGPU→WGSL / WebGL→GLSL），导出不预编译锁死。
   */
  reloadShader?: (id: string) => void;
}

declare global {
  interface Window {
    /** 播放器全局对象（IIFE 构建同时会以 var FailfishPlayer 暴露入口导出） */
    FailfishPlayer?: FailfishPlayerGlobal;
    /** 导出 HTML 的引导脚本写入的资源包 JSON（player 侧双通道之一） */
    __FF_PACK_EL__?: string;
    /** 宿主/嵌入方直接注入的资源包 JSON 字符串（player 约定第一优先级） */
    __FFPACK__?: string;
  }
}

// ---------- 内置可选模块（懒加载；Vite 打包时动态 import 分包，IIFE 单文件时内联） ----------

const BUILTIN_MODULE_MANIFESTS: Readonly<Record<string, ModuleManifest>> = {
  'module-3d': {
    id: 'module-3d',
    name: '3D 渲染模块',
    version: '0.1.0',
    layer: 'module',
    depends: ['engine'],
    optional: true,
    permissions: ['gpu'],
    load: 'lazy',
    source: 'builtin',
    description: '3D 场景渲染器（WebGPU/WebGL）与 3D 摄像机扩展；未加载时引擎以占位渲染',
  },
  'module-shaders': {
    id: 'module-shaders',
    name: '着色器模块',
    version: '0.1.0',
    layer: 'module',
    depends: [],
    optional: true,
    permissions: ['gpu'],
    load: 'lazy',
    source: 'builtin',
    description: '运行时着色器编译（WebGPU→WGSL / WebGL→GLSL）与重载钩子',
  },
  'module-animation': {
    id: 'module-animation',
    name: '动画模块',
    version: '0.1.0',
    layer: 'module',
    depends: [],
    optional: true,
    permissions: [],
    load: 'lazy',
    source: 'builtin',
    description: '骨骼/补间动画数据驱动与播放积木',
  },
};

/** 内置可选模块的动态 import 入口（打包器可静态分析） */
const BUILTIN_MODULE_LOADERS: Readonly<Record<string, () => Promise<Record<string, unknown>>>> = {
  'module-3d': () => import('@failfish-studio/module-3d') as Promise<Record<string, unknown>>,
  'module-shaders': () => import('@failfish-studio/module-shaders') as Promise<Record<string, unknown>>,
  'module-animation': () => import('@failfish-studio/module-animation') as Promise<Record<string, unknown>>,
};

/**
 * 按 doc 的模块声明（libraries/extensions）懒加载内置可选模块。
 * 失败隔离：任一模块加载失败只记录状态，继续 2D 运行时（引擎已有占位），
 * 绝不让异常冒泡导致播放器无法启动。
 */
async function loadDeclaredModules(hub: RegistryHub, doc: ProjectDoc): Promise<void> {
  const declared = new Set<string>();
  for (const ref of [...doc.libraries, ...doc.extensions, ...doc.plugins]) {
    if (BUILTIN_MODULE_LOADERS[ref.id] !== undefined) declared.add(ref.id);
  }
  if (declared.size === 0) return;

  hub.modules.setEntryResolver((id): (() => Promise<LoadableModule>) | undefined => {
    const loader = BUILTIN_MODULE_LOADERS[id];
    if (loader === undefined) return undefined;
    return async () => {
      const mod = await loader();
      return {
        register: async (ctx): Promise<void> => {
          // 模块作者约定：register({ hub, manifest })；同时透传 registry 兼容
          // ModuleRegistry 形状（{ manifest, registry }），两种导出形状都能工作。
          const fn = mod['register'];
          if (typeof fn === 'function') {
            await (fn as (ctx: { hub: RegistryHub; manifest: ModuleManifest; registry: unknown }) => unknown)({
              hub,
              manifest: ctx.manifest,
              registry: hub.modules,
            });
          }
          // 着色器钩子：module-shaders 导出 reloadShader 时挂接到全局预留接口
          const reloadShader = mod['reloadShader'];
          if (id === 'module-shaders' && typeof reloadShader === 'function' && typeof window !== 'undefined') {
            const existing = window.FailfishPlayer;
            window.FailfishPlayer = {
              ...(existing ?? { boot: async () => {} }),
              reloadShader: reloadShader as (id: string) => void,
            };
          }
        },
      };
    };
  });

  for (const id of declared) {
    if (hub.modules.has(id) && hub.modules.state(id) === 'loaded') continue;
    if (!hub.modules.has(id)) hub.modules.register(BUILTIN_MODULE_MANIFESTS[id]);
    const result = await hub.modules.load(id);
    if (!result.ok) {
      console.warn(`[player] 模块 ${id} 加载失败（继续以 2D 运行）：${result.error}`);
    }
  }
}

// ---------- 服务（类库经 vm.services 取用；缺失即 no-op） ----------

export interface PlayerAudioHandle {
  stop(): void;
  setVolume(v: number): void;
}

export interface PlayerAudioService {
  /** 播放音频字节（Uint8Array 或 ArrayBuffer；assetId 相同复用解码缓存） */
  play(
    bytes: Uint8Array | ArrayBuffer,
    opts?: { assetId?: string; volume?: number; loop?: boolean },
  ): PlayerAudioHandle;
  /** 提示音：freq 赫兹、ms 毫秒正弦 */
  beep(freq?: number, ms?: number): PlayerAudioHandle;
  stopAll(): void;
}

function toArrayBuffer(bytes: Uint8Array | ArrayBuffer): ArrayBuffer {
  if (bytes instanceof ArrayBuffer) return bytes;
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

/** AudioEngine 包装：类库经 vm.services.get('audio') 取用 */
function wrapAudio(engine: AudioEngine): PlayerAudioService {
  return {
    play: (bytes, opts) => engine.play(toArrayBuffer(bytes), opts),
    beep: (freq, ms) => engine.beep(freq, ms),
    stopAll: () => engine.stopAll(),
  };
}

/** AudioEngine.playTone 桥接 lib-synth 的 SynthService 契约（编辑器侧同款实现） */
function wrapSynth(engine: AudioEngine): SynthService {
  return {
    playTone: (freq, ms, opts) => {
      const handle = engine.playTone(freq, ms, opts?.type ?? 'sine', opts?.volume ?? 0.5);
      return { stop: (): void => handle.stop(), done: handle.done };
    },
    playNote: (freq, beats, tempoBpm, opts) => {
      const ms = (Math.max(0, beats) * 60_000) / Math.min(1000, Math.max(1, tempoBpm));
      const handle = engine.playTone(freq, ms, opts?.type ?? 'sine', opts?.volume ?? 0.5);
      return { stop: (): void => handle.stop(), done: handle.done };
    },
  };
}

/**
 * 舞台服务：背景覆盖（backdrop override）。
 * v1 直接修改 doc 的内存副本（player 拥有该副本，SceneRuntime 的 getDoc 返回它）。
 */
export interface PlayerStageService {
  readonly entrySceneId: string | null;
  setBackdropColor(color: string): void;
  setBackdropAsset(assetId: string): void;
}

function stageServiceFor(doc: ProjectDoc): PlayerStageService {
  const entrySceneId = (): string | null => doc.entrySceneId ?? doc.rootScenes[0] ?? null;
  const patchBackdrop = (patch: { kind: 'color'; color: string } | { kind: 'asset'; assetId: string }): void => {
    const sceneId = entrySceneId();
    const scene = sceneId !== null ? doc.nodes[sceneId] : undefined;
    if (scene !== undefined && isSceneNode(scene)) scene.background = patch;
  };
  return {
    get entrySceneId(): string | null {
      return entrySceneId();
    },
    setBackdropColor(color: string): void {
      patchBackdrop({ kind: 'color', color });
    },
    setBackdropAsset(assetId: string): void {
      patchBackdrop({ kind: 'asset', assetId });
    },
  };
}

// ---------- 样式（运行时注入：导出 HTML 为单文件，不能依赖外部 CSS） ----------

const PLAYER_STYLE_ID = 'ff-player-runtime-style';
const PLAYER_ROOT_CLASS = 'ff-player-root';

const PLAYER_STYLE_CSS = `
.${PLAYER_ROOT_CLASS}{position:absolute;inset:0;background:#000;display:flex;align-items:center;justify-content:center;overflow:hidden;}
.${PLAYER_ROOT_CLASS}.ff-fixed{position:fixed;}
.ff-player-canvas{display:block;background:#000;}
.ff-player-fullscreen-btn{position:absolute;top:12px;right:12px;min-width:44px;min-height:44px;padding:0 16px;border:1px solid rgba(255,255,255,.4);border-radius:8px;background:rgba(24,24,24,.7);color:#eee;font:14px/1 system-ui,-apple-system,'Segoe UI',sans-serif;cursor:pointer;}
.ff-player-fullscreen-btn:hover{background:rgba(72,72,72,.85);}
.ff-player-fullscreen-btn:focus-visible{outline:2px solid #7ab8ff;outline-offset:2px;}
.ff-player-error{position:absolute;left:0;right:0;bottom:0;max-height:40%;overflow:auto;background:#b91c1c;color:#fff;font:13px/1.5 system-ui,-apple-system,sans-serif;padding:10px 44px 10px 14px;white-space:pre-wrap;display:none;z-index:10;cursor:pointer;}
.ff-player-error.ff-visible{display:block;}
.ff-error-page{position:absolute;inset:0;background:#111;color:#eee;font:15px/1.6 system-ui,-apple-system,sans-serif;padding:32px;overflow:auto;}
.ff-error-page h1{font-size:20px;margin:0 0 16px;color:#ff9f9f;}
.ff-error-page ul{margin:0;padding-left:20px;}
.ff-error-page li{margin:4px 0;color:#ffd9d9;}
.ff-error-page p{color:#bbb;margin-top:16px;}
`;

function ensureStyles(): void {
  if (typeof document === 'undefined') return;
  if (document.getElementById(PLAYER_STYLE_ID) !== null) return;
  const style = document.createElement('style');
  style.id = PLAYER_STYLE_ID;
  style.textContent = PLAYER_STYLE_CSS;
  document.head.appendChild(style);
}

function releaseStylesIfUnused(): void {
  if (typeof document === 'undefined') return;
  if (document.querySelector(`.${PLAYER_ROOT_CLASS}`) !== null) return;
  document.getElementById(PLAYER_STYLE_ID)?.remove();
}

// ---------- DOM 组装 ----------

function fitLetterbox(root: HTMLElement, canvas: HTMLCanvasElement, stageW: number, stageH: number): void {
  const availW = root.clientWidth > 0 ? root.clientWidth : stageW;
  const availH = root.clientHeight > 0 ? root.clientHeight : stageH;
  const scale = Math.min(availW / stageW, availH / stageH);
  canvas.style.width = `${Math.max(1, Math.floor(stageW * scale))}px`;
  canvas.style.height = `${Math.max(1, Math.floor(stageH * scale))}px`;
}

function showBanner(banner: HTMLElement, message: string): void {
  banner.textContent = message;
  banner.classList.add('ff-visible');
}

// ---------- 启动句柄 ----------

export interface BootRuntimeHandle {
  /** 停止运行、解除全局监听并移除舞台 DOM（幂等） */
  dispose(): void;
  /** 播放器持有的工程文档副本（解析失败为 null） */
  readonly doc: ProjectDoc | null;
}

function errorBoot(mount: HTMLElement, title: string, issues: readonly string[]): BootRuntimeHandle {
  ensureStyles();
  const page = document.createElement('div');
  page.className = 'ff-error-page';
  const h1 = document.createElement('h1');
  h1.textContent = title;
  const ul = document.createElement('ul');
  for (const issue of issues) {
    const li = document.createElement('li');
    li.textContent = issue;
    ul.appendChild(li);
  }
  const p = document.createElement('p');
  p.textContent = '资源包无法运行：请回到编辑器重新导出，或检查资源包文件是否完整。';
  page.append(h1, ul, p);
  mount.appendChild(page);
  return {
    doc: null,
    dispose(): void {
      page.remove();
      releaseStylesIfUnused();
    },
  };
}

/**
 * 引导一个资源包（JSON 文本）在指定挂载点运行。
 * HTML 导出、桌面/移动宿主（apps/export-host）与独立播放器共用此入口。
 * 解析/校验失败不抛出——渲染可读中文错误页并返回可 dispose 的句柄。
 */
export async function bootRuntimePack(packJson: string, mount: HTMLElement): Promise<BootRuntimeHandle> {
  if (typeof document === 'undefined') {
    throw new Error('bootRuntimePack 需要浏览器 DOM 环境');
  }
  ensureStyles();

  // 1) 解包：parsePack → packToDoc（结构校验，错误以可读中文呈现）
  const parsed = parsePack(packJson);
  if (parsed.pack === undefined) {
    return errorBoot(mount, '资源包解析失败', parsed.issues);
  }
  const toDoc = packToDoc(parsed.pack);
  if (toDoc.doc === undefined) {
    return errorBoot(mount, '资源包校验失败', toDoc.issues);
  }
  const doc = toDoc.doc;

  // 2) 注册表：引擎 + 核心积木 + 内置类库（播放器需要全部已装载类库）
  const hub = new RegistryHub();
  registerEngine(hub);
  hub.registerBuiltinLibrary(CORE_BLOCKS_MANIFEST, CORE_BLOCK_CLASSES);
  register2dEssentialsLibrary(hub);
  registerMathLibrary(hub);
  registerPhysicsLibrary(hub);
  registerSynthLibrary(hub);

  // 3) doc 声明的可选模块（module-3d 等）懒加载；失败继续 2D（引擎已有占位）
  await loadDeclaredModules(hub, doc);

  // 4) VM + 服务
  const vm = new VirtualMachine({ classRegistry: hub.blockClasses });
  vm.loadDoc(doc);
  const audio = new AudioEngine();
  vm.services.set('audio', wrapAudio(audio));
  vm.services.set('stage', stageServiceFor(doc));
  // 合成器：AudioEngine.playTone 桥接 lib-synth 契约（playTone / playNote）
  vm.services.set('synth', wrapSynth(audio));
  // 物理步进：块只写 effects（phys:* 桥），服务在帧回调里逐帧积分（照
  // module-animation 的挂接模式；编辑器 editor-runtime 同款）
  const physics = new PhysicsService({
    getStageSize: () => ({ width: doc.settings.stageWidth, height: doc.settings.stageHeight }),
  });
  vm.services.set('physics', physics);

  // 5) 舞台 DOM：全屏 letterbox（保持宽高比，黑边）+ 全屏按钮 + 错误横幅
  const root = document.createElement('div');
  root.className = PLAYER_ROOT_CLASS;
  if (mount === document.body) root.classList.add('ff-fixed'); // 播放器独立页全屏；宿主容器内铺满容器
  const canvas = document.createElement('canvas');
  canvas.className = 'ff-player-canvas';
  const fullscreenBtn = document.createElement('button');
  fullscreenBtn.type = 'button';
  fullscreenBtn.className = 'ff-player-fullscreen-btn';
  fullscreenBtn.textContent = '全屏';
  fullscreenBtn.title = '全屏（快捷键 F11 为浏览器原生）';
  const banner = document.createElement('div');
  banner.className = 'ff-player-error';
  banner.title = '点击关闭';
  root.append(canvas, fullscreenBtn, banner);
  mount.appendChild(root);

  // 6) 场景运行时 + 输入（键盘 → vm.setKeyPressed；坐标按舞台逻辑尺寸换算）
  const runtime = new SceneRuntime({ vm, getDoc: () => doc });
  // 预置画布后备存储：规避 CanvasRenderer2D.resize 对 480×360@dpr1 的初值早退
  // （其内部默认值恰为 480×360×1，相同尺寸会被跳过导致画布停留在 300×150 默认值；
  //   engine 侧修复后此行仍是无害的幂等设置）
  const dpr = window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
  canvas.width = Math.max(1, Math.round(doc.settings.stageWidth * dpr));
  canvas.height = Math.max(1, Math.round(doc.settings.stageHeight * dpr));
  runtime.attach(canvas);
  runtime.resize(doc.settings.stageWidth, doc.settings.stageHeight);
  const input = new InputTracker({
    onKey: (key, down) => vm.setKeyPressed(key, down),
    onPointer: (sample) => vm.setPointerDown(sample.down),
  });
  input.attach(canvas, { width: doc.settings.stageWidth, height: doc.settings.stageHeight });

  // 7) letterbox 自适应
  const fit = (): void => fitLetterbox(root, canvas, doc.settings.stageWidth, doc.settings.stageHeight);
  window.addEventListener('resize', fit);
  fit();

  // 8) 全屏按钮（F11 走浏览器原生，不拦截）+ 错误横幅点击关闭
  const toggleFullscreen = (): void => {
    if (document.fullscreenElement !== null) {
      void document.exitFullscreen().catch(() => {});
    } else if (root.requestFullscreen !== undefined) {
      void root.requestFullscreen().catch(() => {});
    }
  };
  fullscreenBtn.addEventListener('click', toggleFullscreen);
  const dismissBanner = (): void => banner.classList.remove('ff-visible');
  banner.addEventListener('click', dismissBanner);

  // 9) 错误边界：window.onerror / unhandledrejection → 横幅，不白屏
  const handleError = (event: ErrorEvent): void => {
    showBanner(banner, `运行时错误：${event.message}\n（点击横幅关闭；页面与舞台仍在运行）`);
  };
  const handleRejection = (event: PromiseRejectionEvent): void => {
    const reason = event.reason instanceof Error ? event.reason.message : String(event.reason);
    showBanner(banner, `未处理的 Promise 拒绝：${reason}\n（点击横幅关闭；页面与舞台仍在运行）`);
  };
  window.addEventListener('error', handleError);
  window.addEventListener('unhandledrejection', handleRejection);

  // 10) 启动：帧循环（含物理逐帧积分）+ 绿旗自动启动
  let physicsLast = performance.now();
  const offPhysicsFrame = runtime.onFrame(() => {
    const now = performance.now();
    const dtMs = Math.min(Math.max(now - physicsLast, 0), 250);
    physicsLast = now;
    physics.stepAll(dtMs, vm.targets());
  });
  runtime.start();
  vm.greenFlag();

  let disposed = false;
  return {
    doc,
    dispose(): void {
      if (disposed) return;
      disposed = true;
      offPhysicsFrame();
      window.removeEventListener('resize', fit);
      window.removeEventListener('error', handleError);
      window.removeEventListener('unhandledrejection', handleRejection);
      try {
        vm.stopAll();
      } catch {
        // 忽略停机异常
      }
      runtime.dispose();
      input.detach();
      audio.dispose();
      root.remove();
      releaseStylesIfUnused();
    },
  };
}
