/**
 * 积木类「背景」（ff.backdrop）：舞台背景颜色（v1 单背景，经 'stage' 服务）。
 * 无 stage 服务时写块 no-op、读块返回空字符串（每库每 key 告警一次）。
 */
import type { BlockClassDefinition } from '@failfish-studio/core';
import { getStageService } from './services';

export const BACKDROP_BLOCKS: BlockClassDefinition = {
  id: 'ff.backdrop',
  label: '背景',
  color: '#f2b230',
  order: 80,
  blocks: [
    {
      opcode: 'ff.backdrop.setcolor',
      shape: 'stack',
      spec: '将背景颜色切换为 %COLOR',
      inputs: { COLOR: { name: 'COLOR', type: 'color', default: '#ffffff' } },
      run: (ctx) => {
        const stage = getStageService(ctx);
        if (stage === undefined) return;
        const color = String(ctx.args.COLOR ?? '#ffffff');
        try {
          stage.setBackdropColor(color);
        } catch {
          // 服务异常不冒泡
        }
      },
    },
    {
      opcode: 'ff.backdrop.color',
      shape: 'reporter',
      spec: '背景颜色',
      evaluate: (ctx) => {
        const stage = getStageService(ctx);
        if (stage === undefined) return '';
        if (typeof stage.getBackdropColor !== 'function') return '';
        try {
          return stage.getBackdropColor() ?? '';
        } catch {
          return '';
        }
      },
    },
  ],
};
