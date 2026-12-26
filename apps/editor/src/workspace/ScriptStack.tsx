/**
 * 单个脚本的渲染与交互：
 * - 视口懒加载（useViewportFade）：视口外只保留占位高度，不渲染积木 DOM；
 *   进入视口重播淡入 + 上移 6px 的弹簧动画（reduced/off 时瞬时）。
 * - BlockStackView 渲染积木链；renderSocket 用 data-ff-socket 包裹已占用的输入槽，
 *   供拖拽控制器做 socket 命中测量（同时保证嵌套报告器也渲染为完整链）。
 */
import type { Block, ProjectDoc, Script, Value } from '@failfish-studio/core';
import { setBlockField, setBlockLiteral } from '@failfish-studio/core';
import { projectActions } from '@failfish-studio/editor';
import { BlockStackView, BlockView, spring, useViewportFade } from '@failfish-studio/ui';
import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { makeDynamicOptions } from '../services/dynamic-options';
import { getClassColor, getDefOf, getOwnerClassOf } from './block-meta';
import { blockSelection } from './selection';

export interface ScriptStackProps {
  script: Script;
  nodeId: string;
  doc: ProjectDoc | null;
  collapsed: boolean;
  highlightBlockId: string | null;
  selectedBlockId: string | null;
  onSelectBlock(blockId: string): void;
}

export function ScriptStack(props: ScriptStackProps): ReactNode {
  const { script, nodeId, doc, collapsed, highlightBlockId, selectedBlockId, onSelectBlock } = props;
  const { ref: fadeRef, visible } = useViewportFade<HTMLDivElement>();
  const enterRef = useRef<HTMLDivElement | null>(null);
  const prevVisible = useRef(false);

  // 进入视口：淡入 + 上移 6px 弹簧（可中断，降级环境瞬时）
  useEffect(() => {
    if (!visible) {
      prevVisible.current = false;
      return;
    }
    if (prevVisible.current) return;
    prevVisible.current = true;
    const el = enterRef.current;
    if (el === null) return;
    spring({
      from: 0,
      to: 1,
      onUpdate: (v) => {
        el.style.opacity = String(v);
        el.style.transform = `translateY(${(1 - v) * 6}px)`;
      },
      onDone: () => {
        el.style.transform = '';
      },
    });
  }, [visible]);

  const dynamicOptions = makeDynamicOptions(doc);

  const onFieldChange = (blockId: string, field: string, value: string): void => {
    projectActions.apply('修改积木选项', (d) => {
      setBlockField(d, nodeId, script.id, blockId, field, value);
    });
  };
  const onLiteralChange = (blockId: string, input: string, value: Value): void => {
    projectActions.apply('修改积木输入', (d) => {
      setBlockLiteral(d, nodeId, script.id, blockId, input, value);
    });
  };

  const renderSocket = (ownerBlockId: string, inputName: string, childBlock: Block): ReactNode => (
    <span
      className="ff-block__slot ff-ws-socket"
      data-ff-socket={inputName}
      data-ff-owner={ownerBlockId}
      title={inputName}
    >
      <BlockStackView
        script={script}
        topId={childBlock.id}
        getDef={getDefOf}
        getClassColor={getClassColor}
        getOwnerClass={getOwnerClassOf}
        dynamicOptions={dynamicOptions}
        onFieldChange={onFieldChange}
        onLiteralChange={onLiteralChange}
        highlightBlockId={highlightBlockId}
        onSelectBlock={onSelectBlock}
        selectedBlockId={selectedBlockId}
        renderSocket={renderSocket}
      />
    </span>
  );

  const topId = script.top;
  const topBlock = topId !== null ? script.blocks[topId] : undefined;
  const topDef = topBlock !== undefined ? getDefOf(topBlock.opcode) : undefined;
  const blockCount = Object.keys(script.blocks).length;

  return (
    <div
      ref={fadeRef}
      className="ff-ws__script"
      style={{ left: script.x, top: script.y }}
      data-script-id={script.id}
      data-top-id={topId ?? ''}
    >
      <div ref={enterRef}>
        {visible && topBlock !== undefined ? (
          collapsed ? (
            <div className="ff-blockstack" data-script-id={script.id} data-top-id={topId ?? ''}>
              <div
                className="ff-blockselect"
                data-block-id={topBlock.id}
                data-opcode={topBlock.opcode}
                onClick={(e) => {
                  if (e.target instanceof Element && e.target.closest('input, select, textarea, button')) return;
                  e.stopPropagation();
                  onSelectBlock(topBlock.id);
                }}
              >
                <BlockView
                  def={topDef}
                  block={topBlock}
                  color={(() => {
                    const owner = getOwnerClassOf(topBlock.opcode);
                    return owner !== undefined ? getClassColor(owner) : undefined;
                  })()}
                  dynamicOptions={dynamicOptions}
                  highlight={highlightBlockId === topBlock.id}
                />
              </div>
              <div className="ff-ws__collapsed-tag">… 共 {blockCount} 块</div>
            </div>
          ) : (
            <BlockStackView
              script={script}
              topId={topId}
              getDef={getDefOf}
              getClassColor={getClassColor}
              getOwnerClass={getOwnerClassOf}
              dynamicOptions={dynamicOptions}
              onFieldChange={onFieldChange}
              onLiteralChange={onLiteralChange}
              highlightBlockId={highlightBlockId}
              onSelectBlock={onSelectBlock}
              selectedBlockId={selectedBlockId}
              renderSocket={renderSocket}
            />
          )
        ) : (
          <div className="ff-ws__placeholder-blocks" style={{ height: Math.max(48, blockCount * 46) }}>
            {visible ? '（空脚本）' : `… ${blockCount} 块`}
          </div>
        )}
      </div>
    </div>
  );
}
