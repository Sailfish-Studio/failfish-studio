/**
 * 核心积木类「事件」（ff.event）。
 * 值约定：广播/枚举选择值存于 block.fields（fields.BROADCAST = 广播 id，
 * VM.broadcast 同时接受 id 与名称）。
 */
import type { BlockClassDefinition } from '../types';

/** 键帽积木 KEY 下拉的静态选项（编辑器展示用；运行时接受归一化后的键名） */
export const KEY_OPTIONS: readonly string[] = [
  '空格',
  '↑',
  '↓',
  '←',
  '→',
  ...'abcdefghijklmnopqrstuvwxyz'.split(''),
  ...'0123456789'.split(''),
  '任意',
];

export const EVENT_BLOCKS: BlockClassDefinition = {
  id: 'ff.event',
  label: '事件',
  color: '#f2b230',
  order: 10,
  blocks: [
    {
      opcode: 'ff.event.start',
      shape: 'hat',
      spec: '当 ⚑ 运行被点击',
      run: () => {},
    },
    {
      opcode: 'ff.event.key',
      shape: 'hat',
      spec: '当按下 %KEY 键',
      inputs: { KEY: { name: 'KEY', type: 'enum', options: KEY_OPTIONS, default: '空格' } },
      run: () => {},
    },
    {
      opcode: 'ff.event.broadcast',
      shape: 'hat',
      spec: '当收到消息 %BROADCAST',
      inputs: { BROADCAST: { name: 'BROADCAST', type: 'broadcast' } },
      run: () => {},
    },
    {
      opcode: 'ff.event.broadcast.send',
      shape: 'stack',
      spec: '广播 %BROADCAST',
      inputs: { BROADCAST: { name: 'BROADCAST', type: 'broadcast' } },
      run: (ctx) => {
        ctx.vm.broadcast(ctx.block.fields.BROADCAST ?? '');
      },
    },
    {
      opcode: 'ff.event.broadcast.wait',
      shape: 'stack',
      spec: '广播 %BROADCAST 并等待',
      inputs: { BROADCAST: { name: 'BROADCAST', type: 'broadcast' } },
      run: (ctx) => ctx.vm.broadcast(ctx.block.fields.BROADCAST ?? '', true),
    },
  ],
};
