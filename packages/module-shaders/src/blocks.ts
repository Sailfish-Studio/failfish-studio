/**
 * 积木类「着色器」（ff.shader）—— 后处理运行时控制（经 post: effects 桥）。
 *
 * %SHADER 为动态枚举（type 'enum' 无 options）：编辑器按 doc.shaders 名单填充
 * （apps 集成 makeDynamicOptions 时实现），运行时值存 block.fields.SHADER，
 * 为 shader id 或名字 —— PostPipeline 侧按 id → 名称 解析。
 * 未解析 / 未启用的后处理安静 no-op（积木绝不抛异常）。
 */
import type { BlockClassDefinition } from '@failfish-studio/core';
import { toNumber } from '@failfish-studio/core';
import { clearPostEffects, postEnableKey, postStrengthKey, setPostEffect } from './postprocess';

export const SHADER_BLOCKS: BlockClassDefinition = {
  id: 'ff.shader',
  label: '着色器',
  color: '#59c059',
  order: 90,
  blocks: [
    {
      opcode: 'ff.shader.post.enable',
      shape: 'stack',
      spec: '启用后处理 %SHADER',
      inputs: { SHADER: { name: 'SHADER', type: 'enum' } },
      run: (ctx) => {
        const key = String(ctx.block.fields.SHADER ?? '').trim();
        if (key === '') return;
        setPostEffect(postEnableKey(key), 1);
        setPostEffect(postStrengthKey(key), 1); // 默认强度 1（可用强度积木覆盖）
      },
    },
    {
      opcode: 'ff.shader.post.strength',
      shape: 'stack',
      spec: '将后处理 %SHADER 强度设为 %V',
      inputs: {
        SHADER: { name: 'SHADER', type: 'enum' },
        V: { name: 'V', type: 'number', default: 1 },
      },
      run: (ctx) => {
        const key = String(ctx.block.fields.SHADER ?? '').trim();
        if (key === '') return;
        const value = toNumber(ctx.args.V ?? 1);
        setPostEffect(postEnableKey(key), 1); // 调强度即视为启用
        setPostEffect(postStrengthKey(key), value);
      },
    },
    {
      opcode: 'ff.shader.post.disableAll',
      shape: 'stack',
      spec: '禁用全部后处理',
      inputs: {},
      run: () => {
        clearPostEffects();
      },
    },
  ],
};
