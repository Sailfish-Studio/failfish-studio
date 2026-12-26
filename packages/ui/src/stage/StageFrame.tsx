/**
 * 舞台框：canvas 等比缩放居中（letterbox 棋盘底）、左上 FPS 徽标、
 * 右上工具按钮组（children：全屏/录制入口等 stageTool 由应用层放入）。
 * 本体含全屏切换按钮；fullscreen=true 时整框 fixed 铺满。
 */
import type { ReactNode, Ref } from 'react';
import { cx } from '../design/cx';
import { IconButton } from '../components/IconButton';

export interface StageFrameProps {
  canvasRef: Ref<HTMLCanvasElement>;
  /** 舞台逻辑尺寸（canvas 分辨率） */
  width: number;
  height: number;
  /** 显示缩放倍率（应用层计算 fit / 用户缩放） */
  scale: number;
  onToggleFullscreen(): void;
  fullscreen: boolean;
  /** 每秒帧数；null/undefined 不显示徽标 */
  fps?: number | null;
  /** 右上工具组额外内容（stageTool 入口） */
  children?: ReactNode;
  className?: string;
}

export function StageFrame({
  canvasRef,
  width,
  height,
  scale,
  onToggleFullscreen,
  fullscreen,
  fps,
  children,
  className,
}: StageFrameProps) {
  return (
    <div className={cx('ff-stage', fullscreen && 'ff-stage--fullscreen', className)}>
      <div className="ff-stage__viewport">
        <div
          className="ff-stage__surface"
          style={{ width, height, transform: `scale(${scale})` }}
        >
          <canvas ref={canvasRef} width={width} height={height} className="ff-stage__canvas" aria-label="舞台" role="img" />
        </div>
      </div>
      {fps !== null && fps !== undefined ? (
        <div className="ff-stage__fps" aria-hidden="true">
          FPS {Math.round(fps)}
        </div>
      ) : null}
      <div className="ff-stage__tools">
        {children}
        <IconButton
          icon={fullscreen ? 'compress' : 'expand'}
          label={fullscreen ? '退出全屏' : '全屏'}
          variant="solid"
          onClick={onToggleFullscreen}
        />
      </div>
    </div>
  );
}
