/**
 * 编辑器运行时单例：VirtualMachine + SceneRuntime + AudioEngine + InputTracker 的组装与生命周期。
 *
 * - hub 取编辑器 app 层单例（services/hub.ts；editor 包未导出 getHub，契约差异见报告）。
 * - 舞台服务：vm.services.set('stage'/'audio'/'synth'/'physics')，类库积木经 ctx.vm.services.get() 访问。
 *   背景色 override 不写回工程文档——SceneRuntime 每帧读「派生文档」
 *   （把 override 合并进 entryScene.background），撤销历史与脏标记不受影响。
 *   'synth'：AudioEngine.playTone 桥接 lib-synth 契约；'physics'：lib-physics 的
 *   PhysicsService 挂到 scene.onFrame 每帧积分（照 module-animation 模式）。
 * - 输入桥：window 键盘（输入控件聚焦时忽略）→ vm.setKeyPressed；
 *   舞台指针 → 世界坐标 + vm.setPointerDown + hitTest 命中（记入 stage.lastHitTargetId）。
 * - start()：vm.loadDoc(最新文档) + greenFlag + scene.start（重启取最新）；
 *   stop()：vm.stopAll + scene.stop；restart()：stop + start。
 * - useRuntime()：React hook，init/dispose 时经模块级 listeners 通知。
 */
import type { ProjectDoc } from '@failfish-studio/core';
import { CloudClient, VirtualMachine, createEmptyProjectDoc, isSceneNode } from '@failfish-studio/core';
import { AudioEngine, InputTracker, SceneRuntime } from '@failfish-studio/engine';
import { PhysicsService } from '@failfish-studio/lib-physics';
import type { SynthService } from '@failfish-studio/lib-synth';
import { useProjectStore, useUiStore } from '@failfish-studio/editor';
import { useEffect, useState } from 'react';
import { debuggerService } from '../services/debugger-service';
import { getHub } from '../services/hub';
import { createStageService, type StageService } from '../services/stage-service';

export interface RuntimeHandle {
  readonly vm: VirtualMachine;
  readonly scene: SceneRuntime;
  readonly audio: AudioEngine;
  readonly input: InputTracker;
  /** 运行时舞台服务（背景 override / 网格 / 指针状态） */
  readonly stage: StageService;
  /** 创建时打开的工程 id（供舞台面板判断「换项目需重建运行时」） */
  readonly projectId: string | null;
  /** 加载当前工程文档并启动（绿旗） */
  start(): void;
  stop(): void;
  /** 停止后以最新文档重启 */
  restart(): void;
  dispose(): void;
}

/** 单例；未初始化（舞台未挂载）返回 null */
let rt: RuntimeHandle | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const l of [...listeners]) {
    try {
      l();
    } catch {
      // 单个监听器异常不影响其余
    }
  }
}

export function getRuntime(): RuntimeHandle | null {
  return rt;
}

export function initRuntime(getDoc: () => ProjectDoc | null, canvas: HTMLCanvasElement): RuntimeHandle {
  disposeRuntime();
  const hub = getHub();
  const vm = new VirtualMachine({ classRegistry: hub.blockClasses });
  const stageService = createStageService(getDoc);
  const initialDoc = getDoc();
  if (initialDoc !== null) vm.loadDoc(initialDoc);

  let blankDoc: ProjectDoc | null = null;
  /** 渲染用派生文档：背景 override 合并；无文档时用空白文档占位（引擎只读不写） */
  const renderDoc = (): ProjectDoc => {
    const doc = getDoc();
    if (doc === null) {
      blankDoc ??= createEmptyProjectDoc('blank', '（未打开项目）');
      return blankDoc;
    }
    const override = stageService.backdropOverride;
    if (override === null) return doc;
    const sceneId = doc.entrySceneId ?? doc.rootScenes[0] ?? null;
    if (sceneId === null) return doc;
    const scene = doc.nodes[sceneId];
    if (scene === undefined || !isSceneNode(scene) || scene.background.kind !== 'color') return doc;
    if (scene.background.color === override) return doc;
    return {
      ...doc,
      nodes: { ...doc.nodes, [sceneId]: { ...scene, background: { kind: 'color', color: override } } },
    };
  };

  const scene = new SceneRuntime({ vm, getDoc: renderDoc });
  scene.attach(canvas);

  const audio = new AudioEngine();
  const input = new InputTracker();
  attachInput(input, canvas, vm, scene, stageService, getDoc);

  // 服务注入：类库积木经 vm.services.get('audio' / 'stage') 访问，缺失即 no-op。
  // audio 契约 = lib-2d-essentials 的 AudioService：play(资源名或 id) → {stop, done}
  let masterVolume = 100;
  const audioAssetBytes = (key: string): Uint8Array | undefined => {
    const doc = getDoc();
    for (const entry of Object.values(doc?.assets ?? {})) {
      if (entry.kind === 'audio' && (entry.name === key || entry.id === key)) {
        return entry.data;
      }
    }
    return undefined;
  };
  vm.services.set('audio', {
    play: (key: string, opts?: { loop?: boolean }) => {
      const bytes = audioAssetBytes(key);
      if (bytes === undefined) return null;
      const v = audio.play(toArrayBuffer(bytes), { assetId: key, loop: opts?.loop, volume: masterVolume / 100 });
      return { stop: () => v.stop(), done: v.done };
    },
    stopAll: () => audio.stopAll(),
    setVolume: (v: number) => {
      masterVolume = Math.min(Math.max(v, 0), 100);
    },
    volume: () => masterVolume,
  });
  vm.services.set('stage', stageService);

  // 合成器服务：'synth' 契约 = lib-synth 的 SynthService（playTone/playNote →
  // {stop, done} | null）。桥接 AudioEngine.playTone（波形振荡器）；playNote 的
  // 拍长按节奏换算为毫秒后同样走 playTone。
  const synth: SynthService = {
    playTone: (freq, ms, opts) => {
      const handle = audio.playTone(freq, ms, opts?.type ?? 'sine', opts?.volume ?? 0.5);
      return { stop: (): void => handle.stop(), done: handle.done };
    },
    playNote: (freq, beats, tempoBpm, opts) => {
      const ms = (Math.max(0, beats) * 60_000) / Math.min(1000, Math.max(1, tempoBpm));
      const handle = audio.playTone(freq, ms, opts?.type ?? 'sine', opts?.volume ?? 0.5);
      return { stop: (): void => handle.stop(), done: handle.done };
    },
  };
  vm.services.set('synth', synth);

  // 物理步进（照 module-animation 的挂接模式）：块只写 effects（phys:* 桥），
  // PhysicsService 在帧回调里对全部目标逐帧积分；服务缺失侧（物理块）不依赖它存在。
  const physics = new PhysicsService({
    getStageSize: () => stageSizeOf(getDoc()),
    getCostumeSize: (target) => stageService.getCostumeSize(target),
  });
  vm.services.set('physics', physics);
  let physicsLast = performance.now();
  const offPhysicsFrame = scene.onFrame(() => {
    const now = performance.now();
    const dtMs = Math.min(Math.max(now - physicsLast, 0), 250);
    physicsLast = now;
    physics.stepAll(dtMs, vm.targets());
  });

  // 云变量：设置中配置了服务器与用户名、且工程存在云变量时连接
  // （默认 settings.cloudServerUrl = wss://clouddata.turbowarp.org，username 为空即不连接）。
  // 上行：VM var-changed 且 ☁ 前缀 → cloud.set；下行 v1 由 CloudClient.onChange 记录（不回写 VM）。
  const cloudSettings = useUiStore.getState().settings;
  const hasCloudVars = (getDoc()?.variables ?? []).some((v) => v.cloud);
  const cloud =
    cloudSettings.cloudServerUrl !== null &&
    cloudSettings.cloudUsername !== '' &&
    hasCloudVars &&
    initialDoc !== null
      ? new CloudClient({
          url: cloudSettings.cloudServerUrl,
          projectId: initialDoc.id,
          username: cloudSettings.cloudUsername,
        })
      : null;
  if (cloud !== null) {
    cloud.onStatus = (state, message) => {
      if (state === 'error') console.warn('[runtime] 云变量连接失败', message);
    };
  }
  const offVarChanged = vm.events.on('var-changed', (event) => {
    if (cloud === null) return;
    const v = (event as { id?: string }).id;
    const variable = getDoc()?.variables.find((x) => x.id === v);
    if (variable !== undefined && variable.cloud && variable.name.startsWith('☁')) {
      const value = (event as { value?: unknown }).value;
      if (typeof value === 'number') cloud.set(variable.name, value);
      else if (typeof value === 'string' && value !== '' && !Number.isNaN(Number(value))) cloud.set(variable.name, value);
    }
  });

  // 动画服务：仅在 module-animation 已装载时挂接（保持懒加载语义；模块加载事件补挂）
  let animationDetach: (() => void) | null = null;
  const attachAnimation = (): void => {
    if (animationDetach !== null) return;
    void import('@failfish-studio/module-animation')
      .then((mod) => {
        if (animationDetach !== null) return;
        const svc = new mod.AnimationService();
        const doc = getDoc();
        if (doc !== null) svc.loadDoc(doc);
        svc.setVarProbe((name) => {
          const d = getDoc();
          const v = d?.variables.find((x) => x.name === name);
          if (v === undefined) return undefined;
          const value = vm.getVarValue(v.id) ?? v.value;
          return typeof value === 'number' ? value : Number(value);
        });
        vm.services.set('animation', svc);
        let last = performance.now();
        const off =
          typeof scene.onFrame === 'function'
            ? scene.onFrame(() => {
                const now = performance.now();
                svc.tick(now - last);
                last = now;
              })
            : null;
        animationDetach = () => {
          off?.();
          vm.services.delete('animation');
          animationDetach = null;
        };
      })
      .catch(() => {
        // 模块不可用（未安装/加载失败）：动画积木走各自的安全 no-op
      });
  };
  if (hub.modules.state('module-animation') === 'loaded') attachAnimation();
  const offModuleLoaded = hub.modules.bus.on('module:loaded', ({ id }) => {
    if (id === 'module-animation') attachAnimation();
  });

  const handle: RuntimeHandle = {
    vm,
    scene,
    audio,
    input,
    stage: stageService,
    projectId: initialDoc?.id ?? null,
    start() {
      const doc = getDoc();
      if (doc !== null) vm.loadDoc(doc);
      const size = stageSizeOf(getDoc());
      scene.resize(size.width, size.height);
      input.attach(canvas, size);
      // 先绑调试服务再发车：bind 会清空线程表，若在 greenFlag 之后会把刚启动的线程抹掉
      debuggerService.bind({ vm }, getDoc);
      vm.greenFlag();
      scene.start();
      // 云变量：随绿旗连接（失败只影响云同步，不阻断运行）
      cloud?.connect();
      // 动画资产随启动刷新（工程文档可能在停止期被编辑）
      if (doc !== null && vm.services.has('animation')) {
        const svc = vm.services.get('animation') as { loadDoc?: (d: ProjectDoc) => void };
        svc.loadDoc?.(doc);
      }
    },
    stop() {
      vm.stopAll();
      scene.stop();
      audio.stopAll();
      cloud?.close();
    },
    restart() {
      this.stop();
      this.start();
    },
    dispose() {
      offModuleLoaded();
      animationDetach?.();
      offPhysicsFrame();
      cloud?.close();
      offVarChanged();
      scene.dispose();
      audio.dispose();
      input.detach();
      debuggerService.unbind();
      stageService.setBackdropColor(null);
    },
  };
  rt = handle;
  debuggerService.bind({ vm }, getDoc);
  notify();
  return handle;
}

export function disposeRuntime(): void {
  if (rt === null) return;
  const handle = rt;
  rt = null;
  try {
    handle.dispose();
  } catch (err) {
    console.error('[runtime] 释放异常', err);
  }
  notify();
}

/**
 * 把（已存在的）运行时重新挂到一块新画布上。
 * 舞台面板随右侧 dock 的 tab 切换会卸载重建——运行时（VM 线程 / 场景状态）
 * 不应随之销毁；StagePanel 卸载时保留单例，重新挂载时只换画布。
 */
export function attachRuntimeCanvas(canvas: HTMLCanvasElement): void {
  const handle = rt;
  if (handle === null) return;
  handle.scene.attach(canvas);
  handle.input.attach(canvas, stageSizeOf(useProjectStore.getState().doc));
}

/** 订阅运行时生命周期（init/dispose）；useRuntime 的底层 */
export function subscribeRuntime(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** React hook：返回当前 RuntimeHandle（舞台未挂载为 null），init/dispose 时刷新 */
export function useRuntime(): RuntimeHandle | null {
  const [handle, setHandle] = useState<RuntimeHandle | null>(() => getRuntime());
  useEffect(() => {
    setHandle(getRuntime());
    return subscribeRuntime(() => setHandle(getRuntime()));
  }, []);
  return handle;
}

// ---------- 内部 ----------

function stageSizeOf(doc: ProjectDoc | null): { width: number; height: number } {
  return {
    width: doc?.settings.stageWidth ?? 480,
    height: doc?.settings.stageHeight ?? 360,
  };
}

function toArrayBuffer(bytes: Uint8Array | ArrayBuffer): ArrayBuffer {
  if (bytes instanceof ArrayBuffer) return bytes;
  return bytes.slice().buffer as ArrayBuffer;
}

function attachInput(
  input: InputTracker,
  canvas: HTMLCanvasElement,
  vm: VirtualMachine,
  scene: SceneRuntime,
  stageService: StageService,
  getDoc: () => ProjectDoc | null,
): void {
  input.onKey = (key, down) => {
    vm.setKeyPressed(key, down);
  };
  input.onPointer = (sample) => {
    stageService.pointer.x = sample.x;
    stageService.pointer.y = sample.y;
    stageService.pointer.down = sample.down;
    vm.setPointerDown(sample.down);
    if (!sample.down) {
      stageService.lastHitTargetId = null;
      return;
    }
    const frame = scene.currentFrame;
    const hit = frame !== null ? input.hitTest(frame.nodes, sample.x, sample.y) : null;
    stageService.lastHitTargetId = hit?.id ?? null;
  };
  input.attach(canvas, stageSizeOf(getDoc()));
}
