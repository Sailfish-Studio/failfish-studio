/**
 * 内建示例工程：不走文件，直接 openProject 即可打开。
 *
 * 脚本：绿旗 → 重复 10 次「将 x 增加 5」→ 将变量「计数」设为 50。
 * 「说」积木属于 lib-2d-essentials（外观类，并行开发中），此处以文档级
 * 说话气泡（ObjectNode.say）预置呈现；类库就绪后可换成真积木。
 */
import type { Block, ProjectDoc } from '@failfish-studio/core';
import { addBlock, addVariable, isObjectNode, updateObject } from '@failfish-studio/core';
import { createFromTemplate } from '@failfish-studio/editor';

const SAMPLE_VARIABLE_ID = 'ff_var_sample_count';

export const SAMPLE_PROJECT_TITLE = '示例 · 会走的鱼';

export const SAMPLE_PROJECT_DESCRIPTION =
  '内建示例：点击绿旗 → 重复 10 次「将 x 增加 5」→ 将变量「计数」设为 50（说话气泡预置）。';

function block(id: string, opcode: string, init: Partial<Block> = {}): Block {
  return {
    id,
    opcode,
    inputs: {},
    fields: {},
    literals: {},
    branches: [],
    next: null,
    ...init,
  };
}

export function buildSampleProject(): ProjectDoc {
  const doc = createFromTemplate('2d', SAMPLE_PROJECT_TITLE);
  doc.description = SAMPLE_PROJECT_DESCRIPTION;

  const obj = Object.values(doc.nodes).find(isObjectNode);
  if (!obj) return doc;

  addVariable(doc, { id: SAMPLE_VARIABLE_ID, name: '计数', cloud: false, value: 0 });

  const hat = block('ff_blk_sample_hat', 'ff.event.start');
  const repeat = block('ff_blk_sample_repeat', 'ff.control.repeat', {
    literals: { TIMES: 10 },
    branches: [null],
  });
  const moveX = block('ff_blk_sample_move', 'ff.object.changex', { literals: { DX: 5 } });
  const setVar = block('ff_blk_sample_setvar', 'ff.variable.set', {
    fields: { VAR: SAMPLE_VARIABLE_ID },
    literals: { VALUE: 50 },
  });

  addBlock(doc, obj.id, hat, null, 60, 40);
  addBlock(doc, obj.id, repeat, { kind: 'next', blockId: hat.id });
  addBlock(doc, obj.id, moveX, { kind: 'branch', blockId: repeat.id, branchIndex: 0 });
  addBlock(doc, obj.id, setVar, { kind: 'next', blockId: repeat.id });

  // 文档级说话气泡（lib-2d-essentials 的「说」积木就绪前的预置呈现）
  updateObject(doc, obj.id, { say: { text: '我一共向右走了 50！', kind: 'say' } });
  return doc;
}
