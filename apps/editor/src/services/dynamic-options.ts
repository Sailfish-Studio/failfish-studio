/**
 * 积木下拉输入的动态选项：variable / list / broadcast 由编辑器按当前工程提供。
 * enum 的静态选项由 BlockView 自行处理（此处返回 undefined 走默认）。
 */
import type { BlockInputSpec, ProjectDoc } from '@failfish-studio/core';
import type { DynamicOptions } from '@failfish-studio/ui';

export function makeDynamicOptions(doc: ProjectDoc | null): DynamicOptions {
  return (spec: BlockInputSpec): Array<{ value: string; label: string }> | undefined => {
    if (doc === null) return [];
    switch (spec.type) {
      case 'variable':
        return doc.variables.map((v) => ({ value: v.id, label: v.cloud ? `☁ ${v.name}` : v.name }));
      case 'list':
        return doc.lists.map((l) => ({ value: l.id, label: l.name }));
      case 'broadcast':
        return doc.broadcasts.map((b) => ({ value: b.id, label: b.name }));
      default:
        return undefined;
    }
  };
}
