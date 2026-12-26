/**
 * 从积木定义构造新的 Block 实例（调色板拖入用）：
 * enum 取 spec.default（无则首项）；variable/list/broadcast 取工程内第一项（无则空）；
 * number/string/any/angle/color 取 default 或类型默认值。
 */
import type { Block, BlockDefinition, ProjectDoc, Value } from '@failfish-studio/core';
import { makeBlockId } from '@failfish-studio/core';

export function createBlockFromDef(def: BlockDefinition, doc: ProjectDoc | null): Block {
  const inputs: Record<string, string | null> = {};
  const fields: Record<string, string> = {};
  const literals: Record<string, Value> = {};
  if (def.inputs !== undefined) {
    for (const [name, spec] of Object.entries(def.inputs)) {
      inputs[name] = null;
      switch (spec.type) {
        case 'enum': {
          const fallback = spec.default !== undefined ? String(spec.default) : '';
          const options = spec.options ?? [];
          fields[name] = options.includes(fallback) ? fallback : (options[0] ?? '');
          break;
        }
        case 'variable':
          fields[name] = doc?.variables[0]?.id ?? '';
          break;
        case 'list':
          fields[name] = doc?.lists[0]?.id ?? '';
          break;
        case 'broadcast':
          fields[name] = doc?.broadcasts[0]?.id ?? '';
          break;
        case 'boolean':
          // 布尔槽只接受子积木，无字面量
          break;
        case 'color':
          literals[name] = typeof spec.default === 'string' ? spec.default : '#ff8c42';
          break;
        default:
          literals[name] = spec.default ?? (spec.type === 'number' || spec.type === 'angle' ? 0 : '');
          break;
      }
    }
  }
  return {
    id: makeBlockId(),
    opcode: def.opcode,
    inputs,
    fields,
    literals,
    branches: Array.from({ length: def.branches ?? 0 }, () => null),
    next: null,
  };
}
