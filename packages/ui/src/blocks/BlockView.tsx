/**
 * 积木视觉（Scratch 拼接手感）：
 * - stack / cap / hat：clip-path polygon（顶部凹口、底部凸榫、帽形拱、cap 无榫）；角部以 4px 斜切近似圆角
 * - reporter：胶囊；boolean：六角 clip-path
 * - c：头（顶凹口）+ 左立柱 + 分支槽 + 中间横条 + 底横条（底凸榫），全部同色拼接
 * - 凸榫伸出元素框 4px，恰好覆盖下一块的顶部凹口 → 视觉无缝
 * - socket 类型：number/angle（圆角输入）、string、boolean（六角内嵌）、enum/variable/list/broadcast（下拉）、color（色块）
 * - 调色板纯展示：不传 block 时内部控件不可交互（ff-block--display）
 * - 缺失积木：missing prop 渲染红色虚线框
 *
 * C 块 spec 约定：文本中的 %BRANCH / %BRANCH1 / %BRANCH2… 标记分支槽位置，
 * 标记之间的文本段（如「否则」）渲染为分支之间的横条。
 */
import type { Block, BlockDefinition, BlockInputSpec, Value } from '@failfish-studio/core';
import type { CSSProperties, ReactNode } from 'react';
import { Fragment } from 'react';
import { cx } from '../design/cx';

/** 动态下拉选项（变量/列表/广播由编辑器按工程提供） */
export type DynamicOptions = (spec: BlockInputSpec) => Array<{ value: string; label: string }> | undefined;

export interface BlockViewProps {
  def?: BlockDefinition;
  block?: Block;
  /** 积木主色（hex 或 CSS 颜色）；缺省用中性积木色 token */
  color?: string;
  onFieldChange?(field: string, value: string): void;
  onLiteralChange?(input: string, value: Value): void;
  dynamicOptions?: DynamicOptions;
  /** 调试器当前块高亮（外发光描边） */
  highlight?: boolean;
  /** C 块分支内容（数组对应各分支槽） */
  children?: ReactNode;
  compact?: boolean;
  /** 渲染红色虚线「缺失积木」；def 缺失时也走此样式 */
  missing?: { label: string };
  /** socket 内容接管（编辑器拖拽层 / 父级注入子积木）；返回 undefined 走默认字面量控件 */
  renderSocket?(inputName: string, spec: BlockInputSpec): ReactNode;
}

type SpecPart =
  | { kind: 'text'; text: string }
  | { kind: 'input'; name: string }
  | { kind: 'branch' };

const BRANCH_RE = /^BRANCH\d*$/i;

function parseSpec(spec: string): SpecPart[] {
  const parts: SpecPart[] = [];
  const re = /%([A-Za-z0-9_]+)/g;
  let last = 0;
  let match = re.exec(spec);
  while (match) {
    if (match.index > last) parts.push({ kind: 'text', text: spec.slice(last, match.index) });
    const name = match[1];
    parts.push(BRANCH_RE.test(name) ? { kind: 'branch' } : { kind: 'input', name });
    last = match.index + match[0].length;
    match = re.exec(spec);
  }
  if (last < spec.length) parts.push({ kind: 'text', text: spec.slice(last) });
  return parts;
}

const literalOf = (block: Block | undefined, name: string, spec: BlockInputSpec): Value | undefined =>
  block?.literals[name] ?? spec.default;

export function BlockView(props: BlockViewProps) {
  const { def, block, color, highlight, compact, missing, children, renderSocket } = props;
  if (missing || !def) {
    const label = missing?.label ?? '未知积木';
    return <div className="ff-block ff-block--missing">缺失积木：{label}</div>;
  }
  const display = !block; // 调色板纯展示
  const classes = cx(
    'ff-block',
    `ff-block--${def.shape}`,
    highlight && 'ff-block--highlight',
    compact && 'ff-block--compact',
    display && 'ff-block--display',
  );
  const style = { ['--ff-block-color']: color ?? 'var(--ff-block-neutral)' } as CSSProperties;
  const parts = parseSpec(def.spec);

  const renderPart = (part: SpecPart, key: string): ReactNode => {
    if (part.kind === 'text') return <span key={key} className="ff-block__text">{part.text}</span>;
    if (part.kind === 'branch') return null;
    const spec = def.inputs?.[part.name];
    if (!spec) {
      // spec 文本引用了未定义的输入：灰色占位
      return (
        <span key={key} className="ff-block__text" style={{ opacity: 0.5 }}>
          %{part.name}
        </span>
      );
    }
    return (
      <BlockSocket
        key={key}
        name={part.name}
        spec={spec}
        block={block}
        display={display}
        onFieldChange={props.onFieldChange}
        onLiteralChange={props.onLiteralChange}
        dynamicOptions={props.dynamicOptions}
        renderSocket={renderSocket}
      />
    );
  };
  const renderParts = (list: readonly SpecPart[]): ReactNode => list.map((p, i) => renderPart(p, String(i)));

  if (def.shape === 'c') {
    const segments: SpecPart[][] = [[]];
    for (const part of parts) {
      if (part.kind === 'branch') segments.push([]);
      else segments[segments.length - 1].push(part);
    }
    const markerCount = segments.length - 1;
    const branchCount = def.branches ?? markerCount;
    const branchChildren: (ReactNode | null)[] = Array.isArray(children)
      ? (children as (ReactNode | null)[])
      : children === undefined || children === null
        ? []
        : [children];
    return (
      <div className={classes} style={style} data-shape="c" data-opcode={def.opcode}>
        <div className="ff-block__head">
          <div className="ff-block__content">{renderParts(segments[0])}</div>
        </div>
        {Array.from({ length: branchCount }, (_, i) => (
          <Fragment key={`branch-${i}`}>
            <div className="ff-block__body">
              <div className="ff-block__pillar" aria-hidden="true" />
              <div className="ff-block__branch">
                {branchChildren[i] ?? <div className="ff-block__branch-empty" />}
              </div>
            </div>
            {i < branchCount - 1 && segments[i + 1] && segments[i + 1].length > 0 ? (
              <div className="ff-block__bar">
                <div className="ff-block__content">{renderParts(segments[i + 1])}</div>
              </div>
            ) : null}
          </Fragment>
        ))}
        {segments.slice(branchCount).map((seg, i) =>
          seg.length > 0 ? (
            <div className="ff-block__bar" key={`tail-${i}`}>
              <div className="ff-block__content">{renderParts(seg)}</div>
            </div>
          ) : null,
        )}
        <div className="ff-block__foot" />
      </div>
    );
  }

  return (
    <div className={classes} style={style} data-shape={def.shape} data-opcode={def.opcode}>
      <div className="ff-block__content">{renderParts(parts)}</div>
    </div>
  );
}

// ---------- socket ----------

interface BlockSocketProps {
  name: string;
  spec: BlockInputSpec;
  block: Block | undefined;
  display: boolean;
  onFieldChange?(field: string, value: string): void;
  onLiteralChange?(input: string, value: Value): void;
  dynamicOptions?: DynamicOptions;
  renderSocket?(inputName: string, spec: BlockInputSpec): ReactNode;
}

function BlockSocket({ name, spec, block, display, onFieldChange, onLiteralChange, dynamicOptions, renderSocket }: BlockSocketProps) {
  // 编辑器层接管（含已连接子积木的内联渲染）
  const custom = renderSocket?.(name, spec);
  if (custom !== undefined && custom !== null) {
    return <span className="ff-block__slot">{custom}</span>;
  }

  // boolean 空槽：六角内嵌
  if (spec.type === 'boolean') {
    if (block && block.inputs[name]) {
      return (
        <span className="ff-block__slot" style={{ minWidth: 28, height: 18, display: 'inline-flex' }} title="已连接布尔积木" />
      );
    }
    return <span className="ff-block__slot ff-block__socket--boolean" aria-label="布尔输入槽" />;
  }

  // 下拉类：enum / variable / list / broadcast
  if (spec.type === 'enum' || spec.type === 'variable' || spec.type === 'list' || spec.type === 'broadcast') {
    const options: Array<{ value: string; label: string }> =
      spec.type === 'enum'
        ? (spec.options ?? []).map((o) => ({ value: o, label: o }))
        : (dynamicOptions?.(spec) ?? []);
    const fieldValue = block?.fields[name] ?? spec.default?.toString() ?? options[0]?.value ?? '';
    if (options.length === 0) {
      return (
        <span className="ff-block__text" style={{ opacity: 0.55 }}>
          （空）
        </span>
      );
    }
    const known = options.some((o) => o.value === fieldValue);
    return (
      <span className="ff-block__slot">
        <select
          className="ff-block__select"
          value={fieldValue}
          tabIndex={display ? -1 : 0}
          aria-label={name}
          onChange={(e) => onFieldChange?.(name, e.currentTarget.value)}
        >
          {!known && fieldValue ? <option value={fieldValue}>{fieldValue}</option> : null}
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </span>
    );
  }

  // 色块
  if (spec.type === 'color') {
    const raw = literalOf(block, name, spec);
    const hex = typeof raw === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw) ? raw : '#ffffff';
    return (
      <span className="ff-block__slot">
        <input
          type="color"
          className="ff-block__color"
          value={hex}
          tabIndex={display ? -1 : 0}
          aria-label={name}
          onChange={(e) => onLiteralChange?.(name, e.currentTarget.value)}
        />
      </span>
    );
  }

  // number / string / any：字面量输入（angle 带单位）
  const value = literalOf(block, name, spec);
  return (
    <span className="ff-block__slot">
      <input
        className={cx('ff-block__input', spec.type === 'string' && 'ff-block__input--string')}
        value={value === undefined ? '' : String(value)}
        inputMode={spec.type === 'number' || spec.type === 'angle' ? 'decimal' : undefined}
        readOnly={display}
        tabIndex={display ? -1 : 0}
        aria-label={name}
        size={1}
        onChange={(e) => {
          if (display) return;
          const raw = e.currentTarget.value;
          if (spec.type === 'number' || spec.type === 'angle') {
            const trimmed = raw.trim();
            if (trimmed === '' || trimmed === '-') return; // 输入进行中
            const parsed = Number(trimmed);
            if (Number.isNaN(parsed)) return;
            onLiteralChange?.(name, parsed);
          } else {
            onLiteralChange?.(name, raw);
          }
        }}
      />
      {spec.type === 'angle' ? <span className="ff-block__angle-unit">°</span> : null}
    </span>
  );
}
