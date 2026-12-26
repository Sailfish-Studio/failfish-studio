/**
 * 调色板 → 工作区拖拽总线（模块级单例入口）。
 * PalettePanel 只依赖本文件；真正的工作区拖拽由 workspace/drag-controller 实现。
 */
export {
  beginPalettePending,
  cancelDrag,
  getDragState,
  isDragActive,
  startPaletteDrag,
  subscribeDrag,
  subscribeDragMove,
  type DragInfo,
  type DragState,
  type DropHighlight,
  type DropTarget,
} from '../workspace/drag-controller';
