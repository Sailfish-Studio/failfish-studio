/**
 * 从 Script 递归渲染积木链（next 链、C 型 branches、输入槽子积木）。
 * 点击积木触发 onSelectBlock（内嵌控件上的点击不会冒泡成选中）；
 * renderSocket 供编辑器拖拽层接管输入槽交互（缺省内联渲染子积木）。
 */
import type { Block, BlockDefinition, Script, Value } from '@failfish-studio/core';
import type { ReactNode } from 'react';
import { cx } from '../design/cx';
import { BlockView, type DynamicOptions } from './BlockView';

export interface BlockStackViewProps {
  script: Script;
  topId: string | null;
  /** opcode → 积木定义 */
  getDef(opcode: string): BlockDefinition | undefined;
  /** 积木类 id → 主色 */
  getClassColor(classId: string): string;
  /** opcode → 所属积木类 id（提供后积木按类着色；缺省用中性色） */
  getOwnerClass?(opcode: string): string | undefined;
  dynamicOptions?: DynamicOptions;
  onFieldChange?(blockId: string, field: string, value: string): void;
  onLiteralChange?(blockId: string, input: string, value: Value): void;
  highlightBlockId?: string | null;
  onSelectBlock?(blockId: string): void;
  selectedBlockId?: string | null;
  /** 编辑器拖拽层接管输入槽：返回 null/undefined 时回退到内联子积木 */
  renderSocket?(blockId: string, inputName: string, childBlock: Block): ReactNode;
}

export function BlockStackView(props: BlockStackViewProps): ReactNode {
  const { script, topId } = props;
  if (!topId) return null;
  const visited = new Set<string>();
  const chain = renderChain(props, topId, visited);
  if (!chain) return null;
  return (
    <div className="ff-blockstack" data-script-id={script.id} data-top-id={topId}>
      {chain}
    </div>
  );
}

function renderChain(props: BlockStackViewProps, topId: string, visited: Set<string>): ReactNode {
  const nodes: ReactNode[] = [];
  let cursor: string | null = topId;
  let guard = 0;
  while (cursor && guard < 100000) {
    guard++;
    const block: Block | undefined = props.script.blocks[cursor];
    if (!block) break;
    const element = renderBlock(props, block.id, visited);
    nodes.push(element);
    cursor = block.next;
  }
  return nodes.length > 0 ? nodes : null;
}

function renderBlock(props: BlockStackViewProps, blockId: string, visited: Set<string>): ReactNode {
  const {
    script,
    getDef,
    getClassColor,
    getOwnerClass,
    dynamicOptions,
    onFieldChange,
    onLiteralChange,
    highlightBlockId,
    onSelectBlock,
    selectedBlockId,
    renderSocket,
  } = props;
  if (visited.has(blockId)) return null; // 环防御
  visited.add(blockId);
  const block = script.blocks[blockId];
  if (!block) return null;
  const def = getDef(block.opcode);
  const owner = getOwnerClass?.(block.opcode);
  const color = owner !== undefined ? getClassColor(owner) : undefined;
  const selected = selectedBlockId === block.id;
  const highlighted = highlightBlockId === block.id;
  const selectable = typeof onSelectBlock === 'function';

  // 输入槽内容：编辑器接管优先，缺省内联渲染子积木
  const socketRenderer = (name: string): ReactNode => {
    const childId = block.inputs[name] ?? null;
    if (!childId) return undefined;
    if (visited.has(childId)) return undefined;
    const childBlock = script.blocks[childId];
    if (!childBlock) return undefined;
    if (renderSocket) {
      const node = renderSocket(block.id, name, childBlock);
      if (node !== undefined && node !== null) return node;
    }
    return renderBlock(props, childId, visited);
  };

  // C 块分支内容
  let branchChildren: (ReactNode | null)[] | undefined;
  if (def && def.shape === 'c') {
    branchChildren = block.branches.map((br) => (br ? renderChain(props, br, visited) : null));
  }

  return (
    <div
      key={block.id}
      className={cx('ff-blockselect', selected && 'ff-blockselect--selected')}
      data-block-id={block.id}
      data-opcode={block.opcode}
      onClick={
        selectable
          ? (e) => {
              const target = e.target instanceof Element ? e.target : null;
              if (target?.closest('input, select, textarea, button')) return;
              e.stopPropagation();
              onSelectBlock?.(block.id);
            }
          : undefined
      }
    >
      <BlockView
        def={def}
        block={block}
        color={color}
        dynamicOptions={dynamicOptions}
        highlight={highlighted}
        missing={def ? undefined : { label: block.opcode }}
        onFieldChange={
          onFieldChange
            ? (field, value) => {
                onFieldChange(block.id, field, value);
              }
            : undefined
        }
        onLiteralChange={
          onLiteralChange
            ? (input, value) => {
                onLiteralChange(block.id, input, value);
              }
            : undefined
        }
        renderSocket={socketRenderer}
      >
        {branchChildren}
      </BlockView>
    </div>
  );
}
