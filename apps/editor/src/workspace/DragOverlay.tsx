/**
 * 拖拽覆盖层：
 * - 吸附高亮（插入细条 / C 块分支虚线框 / 输入槽描边）——渲染在 surface 内；
 * - 拖影（BlockView compact）——portal 到 body、fixed 跟随指针（rAF 直写 DOM，不触发 React 渲染）。
 */
import { BlockView } from '@failfish-studio/ui';
import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { DragState } from './drag-controller';
import { subscribeDragMove } from './drag-controller';

export interface DragOverlayProps {
  drag: DragState;
}

export function DragMarkers({ drag }: DragOverlayProps): ReactNode {
  const h = drag.highlight;
  if (h === null) return null;
  if (h.kind === 'below' || h.kind === 'above') {
    return <div className="ff-ws__marker" style={{ left: h.left, top: h.top, width: h.width }} />;
  }
  if (h.kind === 'branch') {
    return (
      <div className="ff-ws__hl-branch" style={{ left: h.left, top: h.top, width: h.width, height: h.height }} />
    );
  }
  return (
    <div className="ff-ws__hl-socket" style={{ left: h.left, top: h.top, width: h.width, height: h.height }} />
  );
}

export function DragGhost({ drag }: DragOverlayProps): ReactNode {
  const ref = useRef<HTMLDivElement | null>(null);
  const hintRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const place = (x: number, y: number): void => {
      if (ref.current !== null) {
        ref.current.style.left = `${x}px`;
        ref.current.style.top = `${y}px`;
      }
      if (hintRef.current !== null) {
        hintRef.current.style.left = `${x}px`;
        hintRef.current.style.top = `${y}px`;
      }
    };
    place(drag.pointerX, drag.pointerY);
    return subscribeDragMove(place);
  }, [drag.pointerX, drag.pointerY]);
  const color = drag.info.classDef.color;
  const label =
    drag.info.source === 'palette'
      ? drag.info.sticky
        ? '点击工作区放置（Esc 取消）'
        : '松开放置（Esc 取消）'
      : drag.overTrash
        ? '松开删除'
        : '松开放置（Esc 取消）';
  return createPortal(
    <>
      <div ref={ref} className={drag.overTrash ? 'ff-ws-ghost ff-ws-ghost--trash' : 'ff-ws-ghost'}>
        <BlockView def={drag.info.def} compact color={color} />
      </div>
      <div ref={hintRef} className="ff-ws-ghost__hint" aria-hidden="true">
        {label}
      </div>
    </>,
    document.body,
  );
}
