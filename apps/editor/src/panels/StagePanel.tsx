/**
 * 舞台面板：
 * - 挂载 canvas 时 initRuntime（getDoc = 当前工程文档，实时读取 store）。
 * - StageFrame 等比缩放 fit 容器；fps 徽标经 scene.onFrame 订阅（500ms 节流）。
 * - 工具：绿旗（start）/ 停止（stop）/ 坐标网格（scene.showGrid）/ 录制 / 全屏。
 * - 录制（services/stage-recorder）：点按开始（红点呼吸 + mm:ss 时长），再点停止 →
 *   下载 <工程名>-录制.webm + toast；运行停止（vm 'stopped' 事件）自动收尾保存；
 *   面板卸载时若在录 → 停止但不保存；MediaRecorder 不可用 → 按钮禁用（label 说明）。
 * - 摄像机 gizmo（gizmo/CameraGizmo）：选中摄像机且未运行时叠加在舞台画布之上；
 *   gizmo 命令系（camera.nudge.*）与样式在首次挂载时注册（幂等）。
 * - 文档舞台尺寸变化时同步 scene.resize + input 重挂（舞台世界坐标换算）。
 */
import { useProjectStore, useUiStore } from '@failfish-studio/editor';
import { IconButton, StageFrame } from '@failfish-studio/ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { CameraGizmo } from '../gizmo/CameraGizmo';
import { registerCameraGizmo } from '../gizmo/camera-gizmo';
import { attachRuntimeCanvas, disposeRuntime, getRuntime, initRuntime, useRuntime } from '../runtime/editor-runtime';
import { getHub } from '../services/hub';
import {
  downloadRecording,
  formatClock,
  installRecorderStyles,
  stageRecorder,
  StageRecorder,
  type RecorderState,
} from '../services/stage-recorder';

export function StagePanel(): ReactNode {
  const doc = useProjectStore((s) => s.doc);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [canvasEl, setCanvasEl] = useState<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const fpsRef = useRef(0);
  const [fps, setFps] = useState<number | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [showGrid, setShowGrid] = useState(false);
  const [scale, setScale] = useState(1);
  const [rec, setRec] = useState<RecorderState>({ active: false, elapsedMs: 0 });
  const recSupported = useMemo(() => StageRecorder.isSupported(), []);
  const rt = useRuntime();

  const stageW = doc?.settings.stageWidth ?? 480;
  const stageH = doc?.settings.stageHeight ?? 360;
  const projectId = doc?.id ?? null;

  // 画布元素回调 ref：既供运行时（canvasRef），也供 gizmo 覆盖层（canvasEl）
  const attachCanvas = useCallback((el: HTMLCanvasElement | null): void => {
    canvasRef.current = el;
    setCanvasEl(el);
  }, []);

  // gizmo 命令系 + gizmo/录制样式（幂等，首次挂载注入一次）
  useEffect(() => {
    registerCameraGizmo();
    installRecorderStyles();
  }, []);

  // 运行时生命周期：换项目 → 重建；同项目面板重挂 → 只换画布（线程与场景状态保留）。
  // 面板卸载（dock tab 切走）不销毁运行时——调试器/舞台来回切换不打断运行中的项目。
  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    let handle = getRuntime();
    if (handle === null || handle.projectId !== projectId) {
      disposeRuntime();
      handle = initRuntime(() => useProjectStore.getState().doc, canvas);
    } else {
      attachRuntimeCanvas(canvas);
    }
    const off = handle.scene.onFrame((stats) => {
      const now = Date.now();
      if (now - fpsRef.current < 500) return;
      fpsRef.current = now;
      setFps(stats.fps);
    });
    // 后处理链（module-shaders 装载后可用）：每帧末对舞台画布跑用户 shader 全屏 pass；
    // 模块未装载/编译失败一律直绘回退（attachPostPipeline 内部全捕获）。
    let detachPost: (() => void) | null = null;
    void import('@failfish-studio/module-shaders')
      .then((mod) => {
        if (getRuntime() !== handle) return; // 运行时已被重建
        const hub = getHub();
        if (hub.modules.state('module-shaders') !== 'loaded') return;
        detachPost = mod.attachPostPipeline(
          { scene: handle.scene },
          () => canvasRef.current,
          (key) => useProjectStore.getState().doc?.shaders[key] ?? null,
        );
      })
      .catch(() => {
        // module-shaders 不可用：后处理缺省，不影响 2D 渲染
      });
    return () => {
      off();
      detachPost?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  // 舞台逻辑尺寸变化 → 渲染器 + 输入桥同步
  useEffect(() => {
    const rt2 = getRuntime();
    const canvas = canvasRef.current;
    if (rt2 === null || canvas === null) return;
    rt2.scene.resize(stageW, stageH);
    rt2.input.attach(canvas, { width: stageW, height: stageH });
  }, [stageW, stageH]);

  // 容器尺寸 → 等比缩放
  useEffect(() => {
    const el = wrapRef.current;
    if (el === null) return;
    const measure = (): void => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w <= 0 || h <= 0) return;
      setScale(Math.min((w - 16) / stageW, (h - 16) / stageH, 2));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [stageW, stageH, fullscreen]);

  // ---------- 舞台录制 ----------

  // 录制状态订阅（时长计时 250ms 回调）
  useEffect(() => {
    stageRecorder.onStateChange = setRec;
    return () => {
      stageRecorder.onStateChange = null;
    };
  }, []);

  const finalizeRecording = useCallback(async (save: boolean): Promise<void> => {
    const out = await stageRecorder.stop();
    if (!out.ok) {
      if (save) useUiStore.getState().pushToast(`录制未完成：${out.error}`, 'warn');
      return;
    }
    if (!save) return; // 面板卸载等场景：停止但不保存
    const name = useProjectStore.getState().doc?.name ?? '未命名';
    downloadRecording(out.blob, `${name}-录制.webm`);
    useUiStore.getState().pushToast(`已导出录制（${(out.durationMs / 1000).toFixed(1)} 秒）`, 'success');
  }, []);

  const startRecording = useCallback((): void => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const stageFps = useProjectStore.getState().doc?.settings.fps ?? 30;
    const out = stageRecorder.start(canvas, stageFps);
    if (!out.ok) useUiStore.getState().pushToast(out.error, 'error');
  }, []);

  // 运行停止（vm 'stopped'：绿旗停止 / 重载）自动收尾保存录制
  useEffect(() => {
    if (rt === null) return;
    const off = rt.vm.events.on('stopped', () => {
      void finalizeRecording(true);
    });
    return () => {
      off();
    };
  }, [rt, finalizeRecording]);

  // 面板卸载：若仍在录制 → 停止但不保存（不落盘，避免后台意外下载）
  useEffect(() => {
    return () => {
      void stageRecorder.stop();
    };
  }, []);

  const toggleGrid = (): void => {
    const rt2 = getRuntime();
    if (rt2 === null) return;
    const next = !rt2.scene.showGrid;
    rt2.scene.showGrid = next;
    rt2.stage.setShowGrid(next);
    setShowGrid(next);
  };

  return (
    <div className="ff-stagepanel" ref={wrapRef}>
      <StageFrame
        className="ff-stagepanel__frame"
        canvasRef={attachCanvas}
        width={stageW}
        height={stageH}
        scale={scale}
        fps={fps}
        fullscreen={fullscreen}
        onToggleFullscreen={() => setFullscreen((f) => !f)}
      >
        <IconButton
          icon="flag"
          label="运行（绿旗）"
          variant="solid"
          onClick={() => {
            getRuntime()?.start();
          }}
        />
        <IconButton
          icon="stop"
          label="停止全部"
          onClick={() => {
            getRuntime()?.stop();
          }}
        />
        <IconButton
          icon="grid"
          label={showGrid ? '隐藏坐标网格' : '显示坐标网格'}
          aria-pressed={showGrid}
          onClick={toggleGrid}
        />
        {rec.active ? (
          <span className="ff-stagepanel__rec">
            <IconButton
              icon="stop"
              label={`停止录制（已录 ${formatClock(rec.elapsedMs)}）`}
              variant="danger"
              className="ff-stagepanel__rec-btn"
              onClick={() => {
                void finalizeRecording(true);
              }}
            />
            <span className="ff-stagepanel__rec-time" aria-hidden="true">
              <span className="ff-stagepanel__rec-dot" />
              {formatClock(rec.elapsedMs)}
            </span>
          </span>
        ) : (
          <IconButton
            icon="record"
            label={recSupported ? '录制舞台' : '录制舞台（当前浏览器不支持录制）'}
            disabled={!recSupported}
            onClick={startRecording}
          />
        )}
      </StageFrame>
      <CameraGizmo canvas={canvasEl} />
    </div>
  );
}
