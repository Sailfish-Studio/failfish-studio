/**
 * 积木类「声音」（ff.sound）：经 VM 服务定位器 'audio' 服务播放声音。
 *
 * - 无音频服务（编辑器未注入 / SSR）时安全 no-op（每库每 key 告警一次）。
 * - SOUND 为动态枚举（无静态 options）：编辑器按工程 doc.assets 中 kind='audio'
 *   的资源名单填充下拉，值（资源名）原样透传给服务，由服务实现负责解析。
 * - 「直到播放完毕」返回 play 句柄的 done Promise（sequencer 挂起等待）；
 *   服务拒绝（解码失败等）时安静结束。
 * - 音量：服务有 setVolume/volume 走服务；缺失时按 VM 隔离的本地兜底（默认 100）。
 */
import type { BlockClassDefinition, BlockContext, VMFacade } from '@failfish-studio/core';
import { getAudioService, toFinite } from './services';
import type { AudioHandle } from './services';

/** 服务缺失时的音量兜底（按 VM 隔离；0-100） */
const localVolumes = new WeakMap<VMFacade, number>();

function volumeOf(ctx: BlockContext): number {
  const audio = getAudioService(ctx);
  if (audio !== undefined && typeof audio.volume === 'function') {
    try {
      const v = audio.volume();
      if (typeof v === 'number' && Number.isFinite(v)) return v;
    } catch {
      // 回落本地
    }
  }
  return localVolumes.get(ctx.vm) ?? 100;
}

export const SOUND_BLOCKS: BlockClassDefinition = {
  id: 'ff.sound',
  label: '声音',
  color: '#cf65cf',
  order: 75,
  blocks: [
    {
      opcode: 'ff.sound.play',
      shape: 'stack',
      spec: '播放声音 %SOUND',
      inputs: { SOUND: { name: 'SOUND', type: 'enum' } },
      run: (ctx) => {
        const sound = ctx.block.fields.SOUND ?? '';
        if (sound === '') return;
        const audio = getAudioService(ctx);
        if (audio === undefined) return;
        try {
          audio.play(sound);
        } catch {
          // 服务异常不冒泡
        }
      },
    },
    {
      opcode: 'ff.sound.playwait',
      shape: 'stack',
      spec: '播放声音 %SOUND 直到播放完毕',
      inputs: { SOUND: { name: 'SOUND', type: 'enum' } },
      run: (ctx) => {
        const sound = ctx.block.fields.SOUND ?? '';
        if (sound === '') return;
        const audio = getAudioService(ctx);
        if (audio === undefined) return;
        let handle: AudioHandle | null = null;
        try {
          handle = audio.play(sound);
        } catch {
          return;
        }
        // == null 同时兜底服务违规返回 undefined 的情形
        if (handle == null) return;
        if (handle.done == null || typeof handle.done.then !== 'function') return;
        // 等待播放句柄 done；被服务拒绝（解码失败等）时安静结束
        return handle.done.then(
          () => undefined,
          () => undefined,
        );
      },
    },
    {
      opcode: 'ff.sound.stopall',
      shape: 'stack',
      spec: '停止全部声音',
      run: (ctx) => {
        const audio = getAudioService(ctx);
        if (audio === undefined) return;
        try {
          audio.stopAll();
        } catch {
          // 服务异常不冒泡
        }
      },
    },
    {
      opcode: 'ff.sound.setvolume',
      shape: 'stack',
      spec: '将音量设为 %V %',
      inputs: { V: { name: 'V', type: 'number', default: 100 } },
      run: (ctx) => {
        const v = Math.min(Math.max(toFinite(ctx.args.V, 100), 0), 100);
        localVolumes.set(ctx.vm, v);
        const audio = getAudioService(ctx);
        if (audio !== undefined && typeof audio.setVolume === 'function') {
          try {
            audio.setVolume(v);
          } catch {
            // no-op
          }
        }
      },
    },
    {
      opcode: 'ff.sound.volume',
      shape: 'reporter',
      spec: '音量',
      evaluate: (ctx) => volumeOf(ctx),
    },
  ],
};
