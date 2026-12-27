/**
 * 积木类「动画」（ff.animation，#ff6680）。
 *
 * 服务注入：本模块 register(ctx { hub }) 时拿不到 VM（hub 只有注册表），播放器
 * 由宿主在运行时组装时注入 —— editor-runtime / packager runtime-boot 创建
 * AnimationService 并 vm.services.set('animation', svc)（详见 runtime.ts 文件头
 * 「服务注入集成点」）。块实现先查 services.get('animation')：拿不到时每 key
 * console.warn 一次并安全 no-op（绝不抛异常）。
 *
 * 动态枚举约定（与 lib-2d-essentials / module-3d 一致）：%CLIP / %STATE 为
 * type 'enum' 且无静态 options 的槽位 —— 编辑器按工程动态填充名单：
 * doc.animations 中本模块骨骼资产（ff.skeleton-2d/1 与 /2）的片段名（CLIP）
 * 与状态名（STATE）；运行时值存 block.fields（id 或名均可解析）。
 * %NAME 为自由文本输入（发送的信号名，与状态机转移条件 '消息:xxx' 对应）。
 */
import type { BlockClassDefinition, BlockContext, VMFacade } from '@failfish-studio/core';
import { ANIMATION_SERVICE_KEY, type AnimationServiceContract } from './runtime';

// ---------- VM 门面扩展（结构收窄；与 lib-2d-essentials 同款） ----------

interface VMRuntimeExtras {
  getService?(key: string): unknown;
  readonly services?: ReadonlyMap<string, unknown>;
}

type VMWithExtras = VMFacade & VMRuntimeExtras;

const warned = new Set<string>();

function warnOnce(): void {
  if (warned.has(ANIMATION_SERVICE_KEY)) return;
  warned.add(ANIMATION_SERVICE_KEY);
  console.warn(`[module-animation] 服务 "${ANIMATION_SERVICE_KEY}" 不可用，动画积木将安全跳过（宿主未注入 AnimationService）`);
}

/** 查 'animation' 服务并做结构校验（满足 AnimationServiceContract 才返回） */
export function getAnimationService(ctx: BlockContext): AnimationServiceContract | undefined {
  const vm = ctx.vm as VMWithExtras;
  const raw = typeof vm.getService === 'function' ? vm.getService(ANIMATION_SERVICE_KEY) : vm.services?.get(ANIMATION_SERVICE_KEY);
  if (raw === undefined || raw === null) {
    warnOnce();
    return undefined;
  }
  const s = raw as Partial<AnimationServiceContract>;
  if (
    typeof s.play !== 'function' ||
    typeof s.stop !== 'function' ||
    typeof s.switchState !== 'function' ||
    typeof s.sendSignal !== 'function' ||
    typeof s.isPlaying !== 'function' ||
    typeof s.currentStateName !== 'function'
  ) {
    warnOnce();
    return undefined;
  }
  return s as AnimationServiceContract;
}

/** 枚举槽取值（fields 优先，args 兜底） */
function enumValue(ctx: BlockContext, name: string): string {
  const field = ctx.block.fields[name];
  if (field !== undefined && field !== '') return field;
  const arg = ctx.args[name];
  return arg === undefined ? '' : String(arg);
}

// ---------- 积木类 ----------

export const ANIMATION_BLOCKS: BlockClassDefinition = {
  id: 'ff.animation',
  label: '动画',
  color: '#ff6680',
  order: 70,
  blocks: [
    {
      opcode: 'ff.animation.play',
      shape: 'stack',
      spec: '播放动画 %CLIP',
      inputs: { CLIP: { name: 'CLIP', type: 'enum' } },
      run: (ctx) => {
        const svc = getAnimationService(ctx);
        if (svc === undefined) return;
        svc.play(ctx.target, enumValue(ctx, 'CLIP'));
      },
    },
    {
      opcode: 'ff.animation.playAndWait',
      shape: 'stack',
      spec: '播放动画 %CLIP 并等待',
      inputs: { CLIP: { name: 'CLIP', type: 'enum' } },
      run: function* (ctx) {
        const svc = getAnimationService(ctx);
        if (svc === undefined) return;
        const done = svc.playAndWait(ctx.target, enumValue(ctx, 'CLIP'));
        if (done === null) return;
        while (!done()) yield; // 每帧轮询：片段完成一轮 / 停止 / 换段即结束
      },
    },
    {
      opcode: 'ff.animation.stop',
      shape: 'stack',
      spec: '停止动画',
      run: (ctx) => {
        const svc = getAnimationService(ctx);
        if (svc === undefined) return;
        svc.stop(ctx.target);
      },
    },
    {
      opcode: 'ff.animation.switchState',
      shape: 'stack',
      spec: '切换到动画状态 %STATE',
      inputs: { STATE: { name: 'STATE', type: 'enum' } },
      run: (ctx) => {
        const svc = getAnimationService(ctx);
        if (svc === undefined) return;
        svc.switchState(ctx.target, enumValue(ctx, 'STATE'));
      },
    },
    {
      opcode: 'ff.animation.signal',
      shape: 'stack',
      spec: '发送动画信号 %NAME',
      inputs: { NAME: { name: 'NAME', type: 'string', default: '' } },
      run: (ctx) => {
        const svc = getAnimationService(ctx);
        if (svc === undefined) return;
        const name = String(ctx.args.NAME ?? '').trim();
        if (name !== '') svc.sendSignal(ctx.target, name);
      },
    },
    {
      opcode: 'ff.animation.playing',
      shape: 'boolean',
      spec: '正在播放动画?',
      evaluate: (ctx) => {
        const svc = getAnimationService(ctx);
        return svc === undefined ? false : svc.isPlaying(ctx.target);
      },
    },
    {
      opcode: 'ff.animation.state',
      shape: 'reporter',
      spec: '当前动画状态',
      evaluate: (ctx) => {
        const svc = getAnimationService(ctx);
        return svc === undefined ? '' : svc.currentStateName(ctx.target);
      },
    },
  ],
};

/** 供测试/宿主核对的 opcode 清单 */
export const ANIMATION_OPCODES: readonly string[] = ANIMATION_BLOCKS.blocks.map((b) => b.opcode);
