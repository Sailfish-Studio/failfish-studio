/**
 * 调色板面板：搜索过滤 + PaletteView + 缺失类库提示。
 * - 拖拽：pointerdown 进入拾取等待（拖动阈值 / 触屏长按 250ms），
 *   click（onPick）进入粘性拖拽——两条路径都经 drag-bus 交给工作区控制器。
 * - hub 状态订阅：模块加载/卸载（= 积木类注册/反注册）与贡献变化时刷新。
 */
import type { BlockClassDefinition, BlockDefinition } from '@failfish-studio/core';
import { useProjectStore } from '@failfish-studio/editor';
import { Icon, PaletteView, SearchInput } from '@failfish-studio/ui';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { makeDynamicOptions } from '../services/dynamic-options';
import { beginPalettePending, startPaletteDrag } from '../services/drag-bus';
import { getHub } from '../services/hub';

export function PalettePanel(): ReactNode {
  const doc = useProjectStore((s) => s.doc);
  const [query, setQuery] = useState('');
  const [hubVersion, setHubVersion] = useState(0);
  const lastPointer = useRef({ x: 0, y: 0 });
  const hub = getHub();

  useEffect(() => {
    const bump = (): void => setHubVersion((v) => v + 1);
    const offs = [
      hub.modules.bus.on('module:loaded', bump),
      hub.modules.bus.on('module:unloaded', bump),
      hub.modules.bus.on('module:failed', bump),
      hub.modules.bus.on('contribution:changed', bump),
    ];
    return () => {
      for (const off of offs) off();
    };
  }, [hub]);
  void hubVersion;

  const classes = hub.blockClasses.list();
  const missing = hub.blockClasses.missingClasses();
  const dynamicOptions = makeDynamicOptions(doc);

  const onPick = (def: BlockDefinition, classDef: BlockClassDefinition): void => {
    startPaletteDrag(def, classDef, lastPointer.current.x, lastPointer.current.y);
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    lastPointer.current = { x: e.clientX, y: e.clientY };
    if (!(e.target instanceof Element)) return;
    const item = e.target.closest<HTMLElement>('[data-opcode]');
    if (item === null) return;
    const opcode = item.dataset.opcode ?? '';
    const resolved = hub.blockClasses.resolveOpcode(opcode);
    if (resolved === undefined) return;
    const classDef = hub.blockClasses.getResolved(resolved.classId)?.def;
    if (classDef === undefined) return;
    beginPalettePending(e.nativeEvent, resolved.def, classDef);
  };

  return (
    <div className="ff-pal" data-ff-palette-root aria-label="积木调色板">
      {missing.length > 0 ? (
        <div className="ff-pal__warn">
          <div className="ff-ed__warn">
            <Icon name="warning" size={15} />
            <span>
              有 {missing.length} 个积木类在等待依赖类库：
              {missing.map((m) => `${m.def.label}（缺 ${m.missingParent}）`).join('、')}
              。安装对应类库后自动恢复。
            </span>
          </div>
        </div>
      ) : null}
      <div className="ff-pal__search">
        <SearchInput value={query} onChange={setQuery} label="搜索积木" placeholder="搜索积木（名称 / opcode）" />
      </div>
      <div className="ff-pal__body" onPointerDown={onPointerDown}>
        <PaletteView
          classes={classes}
          onPick={onPick}
          dynamicOptions={dynamicOptions}
          query={query}
          className="ff-pal__palette"
        />
      </div>
      <div className="ff-ed__hint" style={{ padding: '0 var(--ff-space-3) var(--ff-space-2)' }}>
        提示：拖拽积木到右侧工作区；点击积木后再点击工作区放置（Esc 取消）。
      </div>
    </div>
  );
}
