/**
 * 舞台面板：
 * - 挂载 canvas 时 initRuntime（getDoc = 当前工程文档，实时读取 store）。
 * - StageFrame 等比缩放 fit 容器；fps 徽标经 scene.onFrame 订阅（500ms 节流）。
 * - 工具：绿旗（start）/ 停止（stop）/ 坐标网格（scene.showGrid）/ 全屏；
 *   录制入口为 v1 占位（未实现，报告已注明）。
 * - 文档舞台尺寸变化时同步 scene.resize + input 重挂（舞台世界坐标换算）。
 */
import { useProjectStore } from '@failfish-studio/editor';
import { IconButton, StageFrame } from '@failfish-studio/ui';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { attachRuntimeCanvas, disposeRuntime, getRuntime, initRuntime } from '../runtime/editor-runtime';
import { getHub } from '../services/hub';

export function StagePanel(): ReactNode {
  const doc = useProjectStore((s) => s.doc);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const fpsRef = useRef(0);
  const [fps, setFps] = useState<number | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [showGrid, setShowGrid] = useState(false);
  const [scale, setScale] = useState(1);

  const stageW = doc?.settings.stageWidth ?? 480;
  const stageH = doc?.settings.stageHeight ?? 360;
  const projectId = doc?.id ?? null;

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
    const rt = getRuntime();
    const canvas = canvasRef.current;
    if (rt === null || canvas === null) return;
    rt.scene.resize(stageW, stageH);
    rt.input.attach(canvas, { width: stageW, height: stageH });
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

  const toggleGrid = (): void => {
    const rt = getRuntime();
    if (rt === null) return;
    const next = !rt.scene.showGrid;
    rt.scene.showGrid = next;
    rt.stage.setShowGrid(next);
    setShowGrid(next);
  };

  return (
    <div className="ff-stagepanel" ref={wrapRef}>
      <StageFrame
        className="ff-stagepanel__frame"
        canvasRef={canvasRef}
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
        <IconButton icon="camera" label="录制（v1 未实现）" disabled />
      </StageFrame>
    </div>
  );
}
