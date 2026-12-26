/**
 * 积木类「外观·扩展」（ff.looks.ext）：库内继承「外观」（ff.looks）的演示，
 * 在父类气泡/造型/特效/图层级之上追加定时说话块。
 */
import type { BlockClassDefinition } from '@failfish-studio/core';
import { toString as valueToString } from '@failfish-studio/core';
import { toFinite } from './services';

export const LOOKS_EXT_BLOCKS: BlockClassDefinition = {
  id: 'ff.looks.ext',
  label: '外观·扩展',
  color: '#9966ff',
  extends: 'ff.looks',
  order: 85,
  blocks: [
    {
      // 生成器：先说话，逐帧等到时限后清空气泡；
      // 若期间气泡已被后续积木替换（文本/类型不同），保留新气泡不吞掉。
      opcode: 'ff.looks.ext.sayfor',
      shape: 'stack',
      spec: '说 %TEXT %SECONDS 秒',
      inputs: {
        TEXT: { name: 'TEXT', type: 'string', default: '你好！' },
        SECONDS: { name: 'SECONDS', type: 'number', default: 2 },
      },
      run: function* (ctx) {
        const text = valueToString(ctx.args.TEXT ?? '');
        ctx.target.say = text === '' ? null : { text, kind: 'say' };
        const seconds = Math.max(0, toFinite(ctx.args.SECONDS, 0));
        const end = ctx.vm.now() + seconds * 1000;
        while (ctx.vm.now() < end) yield;
        const current = ctx.target.say;
        if (current !== null && current.kind === 'say' && current.text === text) {
          ctx.target.say = null;
        }
      },
    },
  ],
};
