/**
 * 编辑器运行时单例：VirtualMachine + SceneRuntime + AudioEngine + InputTracker 的组装与生命周期。
 *
 * - hub 取编辑器 app 层单例（services/hub.ts；editor 包未导出 getHub，契约差异见报告）。
 * - 舞台服务：vm.services.set('stage'/'audio')，类库积木经 ctx.vm.services.get() 访问。
 *   背景色 override 不写回工程文档——SceneRuntime 每帧读「派生文档」
 *   （把 override 合并进 entryScene.background），撤销历史与脏标记不受影响。
 * - 输入桥：window 键盘（输入控件聚焦时忽略）→ vm.setKeyPressed；
 *   舞台指针 → 世界坐标 + vm.setPointerDown + hitTest 命中（记入 stage.lastHitTargetId）。
 * - start()：vm.loadDoc(最新文档) + greenFlag + scene.start（重启取最新）；
 *   stop()：vm.stopAll + scene.stop；restart()：stop + start。
 * - useRuntime()：React hook，init/dispose 时经模块级 listeners 通知。
 */
import type { ProjectDoc } from '@failfish-studio/core';
import { VirtualMachine, createEmptyProjectDoc, isSceneNode } from '@failfish-studio/core';
import { AudioEngine, InputTracker, SceneRuntime } from '@failfish-studio/engine';
import { useProjectStore } from '@failfish-studio/editor';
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
  const stageService = createStageService();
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

  // 服务注入：类库积木经 vm.services.get('audio' / 'stage') 访问，缺失即 no-op
  vm.services.set('audio', {
    play: (bytes: Uint8Array | ArrayBuffer, opts?: { assetId?: string; volume?: number; loop?: boolean }) =>
      audio.play(toArrayBuffer(bytes), opts),
    beep: (freq?: number, ms?: number) => audio.beep(freq, ms),
    stopAll: () => audio.stopAll(),
  });
  vm.services.set('stage', stageService);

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
    },
    stop() {
      vm.stopAll();
      scene.stop();
      audio.stopAll();
    },
    restart() {
      this.stop();
      this.start();
    },
    dispose() {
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
