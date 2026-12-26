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
import { disposeRuntime, getRuntime, initRuntime } from '../runtime/editor-runtime';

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

  // 运行时初始化（卸载时释放；StrictMode 双挂载安全：init 幂等）
  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const handle = initRuntime(() => useProjectStore.getState().doc, canvas);
    const off = handle.scene.onFrame((stats) => {
      const now = Date.now();
      if (now - fpsRef.current < 500) return;
      fpsRef.current = now;
      setFps(stats.fps);
    });
    return () => {
      off();
      disposeRuntime();
    };
  }, []);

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
