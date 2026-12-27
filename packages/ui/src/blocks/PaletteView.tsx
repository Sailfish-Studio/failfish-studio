/**
 * 积木调色板：左侧积木类 chip 列表（色点 + 数量 + 折叠）+ 右侧按类分节的积木网格。
 * - 每个块用 useStaggerEnter(类内索引) 弹簧交错入场；分节进入视口（200px 提前量）才挂载，
 *   滚动到新类时交错继续；再次展开同一类会重新交错。
 * - query 过滤：按 spec 文本（含/不含 %占位）与 opcode，忽略大小写；搜索时全部分节强制展开。
 */
import type { ResolvedBlockClass, BlockClassDefinition, BlockDefinition } from '@failfish-studio/core';
import { useCallback, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { cx } from '../design/cx';
import { getMotionLevel, useClientLayoutEffect, useStaggerEnter, useViewportFade } from '../design/motion';
import { Icon } from '../components/Icon';
import { EmptyState } from '../components/EmptyState';
import { BlockView, type DynamicOptions } from './BlockView';

export interface PaletteViewProps {
  classes: readonly ResolvedBlockClass[];
  onPick(def: BlockDefinition, classDef: BlockClassDefinition): void;
  dynamicOptions?: DynamicOptions;
  /** 各类默认折叠 */
  collapsedByDefault?: boolean;
  /** 搜索词：按 spec 文本 / opcode 过滤 */
  query?: string;
  className?: string;
}

function matchesQuery(def: BlockDefinition, q: string): boolean {
  if (!q) return true;
  const opcode = def.opcode.toLowerCase();
  const raw = def.spec.toLowerCase();
  const stripped = def.spec.replace(/%[A-Za-z0-9_]+/g, '').trim().toLowerCase();
  return opcode.includes(q) || raw.includes(q) || stripped.includes(q);
}

export function PaletteView({
  classes,
  onPick,
  dynamicOptions,
  collapsedByDefault = false,
  query = '',
  className,
}: PaletteViewProps) {
  const q = query.trim().toLowerCase();
  const searching = q.length > 0;
  const [collapsedMap, setCollapsedMap] = useState<Record<string, boolean>>({});
  const sectionRefs = useRef(new Map<string, HTMLElement | null>());

  const isCollapsed = useCallback(
    (classId: string): boolean => (searching ? false : (collapsedMap[classId] ?? collapsedByDefault)),
    [searching, collapsedMap, collapsedByDefault],
  );
  const scrollToSection = useCallback((classId: string): void => {
    const el = sectionRefs.current.get(classId);
    if (!el) return;
    el.scrollIntoView({
      behavior: getMotionLevel() === 'full' ? 'smooth' : 'auto',
      block: 'start',
    });
  }, []);
  const toggle = useCallback(
    (classId: string, reveal: boolean): void => {
      const next = !isCollapsed(classId);
      setCollapsedMap((prev) => ({ ...prev, [classId]: next }));
      if (reveal && !next) scrollToSection(classId);
    },
    [isCollapsed, scrollToSection],
  );

  const sections = useMemo(() => {
    return classes
      .map((resolved) => ({
        resolved,
        blocks: [...resolved.blocks.values()].filter((def) => !def.hidden && matchesQuery(def, q)),
      }))
      .filter((s) => s.blocks.length > 0);
  }, [classes, q]);

  if (sections.length === 0) {
    return (
      <div className={cx('ff-palette', className)}>
        <div className="ff-palette__empty">
          <EmptyState icon="search" title="未找到匹配的积木" description={`没有与「${query.trim()}」匹配的积木`} />
        </div>
      </div>
    );
  }

  return (
    <div className={cx('ff-palette', className)}>
      <nav className="ff-palette__rail" aria-label="积木类列表">
        {sections.map(({ resolved, blocks }) => {
          const collapsed = isCollapsed(resolved.def.id);
          return (
            <button
              key={resolved.def.id}
              type="button"
              className="ff-palette__chip"
              aria-expanded={!collapsed}
              aria-controls={`ff-palette-section-${resolved.def.id}`}
              onClick={() => toggle(resolved.def.id, true)}
            >
              <span
                className="ff-palette__chip-dot"
                style={{ background: resolved.def.color ?? 'var(--ff-block-neutral)' }}
              />
              <span className="ff-palette__chip-label">{resolved.def.label}</span>
              <span className="ff-palette__chip-count">{blocks.length}</span>
              <Icon name={collapsed ? 'chevronRight' : 'chevronDown'} size={12} />
            </button>
          );
        })}
      </nav>
      <div className="ff-palette__body">
        {sections.map(({ resolved, blocks }) => (
          <PaletteSection
            key={resolved.def.id}
            resolved={resolved}
            blocks={blocks}
            collapsed={isCollapsed(resolved.def.id)}
            onToggle={() => toggle(resolved.def.id, false)}
            dynamicOptions={dynamicOptions}
            onPick={onPick}
            registerRef={(el) => sectionRefs.current.set(resolved.def.id, el)}
          />
        ))}
      </div>
    </div>
  );
}

interface PaletteSectionProps {
  resolved: ResolvedBlockClass;
  blocks: readonly BlockDefinition[];
  collapsed: boolean;
  onToggle(): void;
  dynamicOptions?: DynamicOptions;
  onPick(def: BlockDefinition, classDef: BlockClassDefinition): void;
  registerRef(el: HTMLElement | null): void;
}

function PaletteSection({ resolved, blocks, collapsed, onToggle, dynamicOptions, onPick, registerRef }: PaletteSectionProps) {
  const classDef = resolved.def;
  const color = classDef.color ?? 'var(--ff-block-neutral)';
  const { ref: fadeRef, visible } = useViewportFade<HTMLElement>();
  const [revealed, setRevealed] = useState(false);
  // layout effect 锁存（绘制前）：useViewportFade 的同步兜底在同帧的 layout
  // effect 里给出 visible=true，链式 setRevealed(true) → 积木挂载在首帧绘制前
  // 完成，首节（挂载即在视口内）的积木首帧即渲染，不闪空占位。
  useClientLayoutEffect(() => {
    if (visible) setRevealed(true);
  }, [visible]);
  const setRef = (el: HTMLElement | null): void => {
    fadeRef(el);
    registerRef(el);
  };
  return (
    <section ref={setRef} id={`ff-palette-section-${classDef.id}`} className="ff-palette__section" data-class-id={classDef.id}>
      <header className="ff-palette__section-head">
        <button type="button" className="ff-palette__chip" aria-expanded={!collapsed} onClick={onToggle}>
          <span className="ff-palette__chip-dot" style={{ background: color }} />
          <span className="ff-palette__chip-label">{classDef.label}</span>
          <span className="ff-palette__chip-count">{blocks.length}</span>
          <Icon name={collapsed ? 'chevronRight' : 'chevronDown'} size={12} />
        </button>
      </header>
      {!collapsed ? (
        <div
          className="ff-palette__grid"
          style={revealed ? undefined : { minHeight: blocks.length * 52 }}
        >
          {revealed
            ? blocks.map((def, index) => (
                <PaletteBlockItem
                  key={def.opcode}
                  def={def}
                  classDef={classDef}
                  color={color}
                  index={index}
                  onPick={onPick}
                  dynamicOptions={dynamicOptions}
                />
              ))
            : null}
        </div>
      ) : null}
    </section>
  );
}

interface PaletteBlockItemProps {
  def: BlockDefinition;
  classDef: BlockClassDefinition;
  color: string;
  index: number;
  onPick(def: BlockDefinition, classDef: BlockClassDefinition): void;
  dynamicOptions?: DynamicOptions;
}

function PaletteBlockItem({ def, classDef, color, index, onPick, dynamicOptions }: PaletteBlockItemProps) {
  const { ref, style } = useStaggerEnter(index, []);
  const label = def.spec.replace(/%[A-Za-z0-9_]+/g, '…');
  const pick = (): void => onPick(def, classDef);
  return (
    <div
      ref={ref}
      style={style}
      className="ff-palette__block"
      role="button"
      tabIndex={0}
      data-opcode={def.opcode}
      aria-label={label}
      title={def.opcode}
      onClick={pick}
      onKeyDown={(e: React.KeyboardEvent): void => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          pick();
        }
      }}
    >
      <BlockView def={def} color={color} dynamicOptions={dynamicOptions} />
    </div>
  );
}
