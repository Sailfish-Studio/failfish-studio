/**
 * 积木类「感知」（ff.sensing）：按键、鼠标、计时器、日期时间与目标坐标。
 *
 * - 按键/指针：vm.keyPressed(key)（键名与核心事件类 KEY_OPTIONS 一致）；
 *   指针按下经 VirtualMachine.pointerDown（门面类型暂未声明，services.isPointerDown 收窄）。
 * - 计时器：模块级起点时间戳 —— 复位计时器改起点；未起表时首次读取按 0 计。
 * - 目标坐标：TARGET 枚举值「自己」或对象名/对象 id，vm.targets() 按名查找，
 *   找不到按 0 兜底。
 */
import type { BlockClassDefinition, BlockContext, TargetApi } from '@failfish-studio/core';
import { KEY_OPTIONS } from '@failfish-studio/core';
import { isPointerDown } from './services';

/** 计时器起点（ms）；null = 尚未起表（首次读取时置为当前时刻，读数 0） */
let timerStart: number | null = null;

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'] as const;

/** 按「自己 / 对象名 / 对象 id」查找目标；找不到返回 null（读数按 0 处理） */
function findTarget(ctx: BlockContext): TargetApi | null {
  const field = ctx.block.fields.TARGET;
  if (field === undefined || field === '' || field === '自己') return ctx.target;
  for (const t of ctx.vm.targets()) {
    if (t.id === field || t.name === field) return t;
  }
  return null;
}

export const SENSING_BLOCKS: BlockClassDefinition = {
  id: 'ff.sensing',
  label: '感知',
  color: '#4cbfe6',
  order: 70,
  blocks: [
    {
      opcode: 'ff.sensing.keydown',
      shape: 'boolean',
      spec: '按下 %KEY 键？',
      inputs: { KEY: { name: 'KEY', type: 'enum', options: KEY_OPTIONS, default: '空格' } },
      evaluate: (ctx) => ctx.vm.keyPressed(ctx.block.fields.KEY ?? ''),
    },
    {
      opcode: 'ff.sensing.mousedown',
      shape: 'boolean',
      spec: '鼠标被按下？',
      evaluate: (ctx) => isPointerDown(ctx),
    },
    {
      opcode: 'ff.sensing.resettimer',
      shape: 'stack',
      spec: '复位计时器',
      run: (ctx) => {
        timerStart = ctx.vm.now();
      },
    },
    {
      opcode: 'ff.sensing.timer',
      shape: 'reporter',
      spec: '计时器',
      evaluate: (ctx) => {
        if (timerStart === null) timerStart = ctx.vm.now();
        return (ctx.vm.now() - timerStart) / 1000;
      },
    },
    {
      // 「星期」返回中文星期名（日/一/…/六）；其余返回数字（月为 1-12）
      opcode: 'ff.sensing.current',
      shape: 'reporter',
      spec: '当前 %UNIT',
      inputs: {
        UNIT: { name: 'UNIT', type: 'enum', options: ['年', '月', '日', '星期', '时', '分', '秒'], default: '年' },
      },
      evaluate: (ctx) => {
        const d = new Date();
        switch (ctx.block.fields.UNIT ?? '年') {
          case '月':
            return d.getMonth() + 1;
          case '日':
            return d.getDate();
          case '星期':
            return WEEKDAYS[d.getDay()];
          case '时':
            return d.getHours();
          case '分':
            return d.getMinutes();
          case '秒':
            return d.getSeconds();
          default:
            return d.getFullYear();
        }
      },
    },
    {
      // 动态枚举：编辑器把「自己」+ 工程对象名单填入下拉，值存 block.fields.TARGET
      opcode: 'ff.sensing.xpos',
      shape: 'reporter',
      spec: '目标 %TARGET 的 x 坐标',
      inputs: { TARGET: { name: 'TARGET', type: 'enum', options: ['自己'], default: '自己' } },
      evaluate: (ctx) => findTarget(ctx)?.x ?? 0,
    },
    {
      opcode: 'ff.sensing.ypos',
      shape: 'reporter',
      spec: '目标 %TARGET 的 y 坐标',
      inputs: { TARGET: { name: 'TARGET', type: 'enum', options: ['自己'], default: '自己' } },
      evaluate: (ctx) => findTarget(ctx)?.y ?? 0,
    },
  ],
};
