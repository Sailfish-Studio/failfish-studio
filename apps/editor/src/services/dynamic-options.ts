/**
 * 积木下拉输入的动态选项：
 * - variable / list / broadcast：按当前工程提供（值为 id）。
 * - enum 且无静态 options：按输入名约定提供工程派生名单（造型/声音/片段/状态/目标），
 *   值为显示名（运行时块按名解析，与类库约定一致）。
 */
import { isObjectNode, type BlockInputSpec, type ProjectDoc } from '@failfish-studio/core';
import type { DynamicOptions } from '@failfish-studio/ui';

const costumeOptions = (doc: ProjectDoc, nodeName: string | null): Array<{ value: string; label: string }> => {
  const node = nodeName === null ? undefined : doc.nodes[nodeName];
  if (node === undefined || !isObjectNode(node)) return [];
  return node.costumes.map((c) => ({ value: c.name, label: c.name }));
};

export function makeDynamicOptions(doc: ProjectDoc | null, selectedNodeId: string | null = null): DynamicOptions {
  return (spec: BlockInputSpec): Array<{ value: string; label: string }> | undefined => {
    if (doc === null) return [];
    switch (spec.type) {
      case 'variable':
        return doc.variables.map((v) => ({ value: v.id, label: v.cloud ? `☁ ${v.name}` : v.name }));
      case 'list':
        return doc.lists.map((l) => ({ value: l.id, label: l.name }));
      case 'broadcast':
        return doc.broadcasts.map((b) => ({ value: b.id, label: b.name }));
      case 'enum': {
        if (spec.options !== undefined && spec.options.length > 0) return undefined; // 静态枚举走默认
        switch (spec.name.toUpperCase()) {
          case 'COSTUME':
            return costumeOptions(doc, selectedNodeId);
          case 'SOUND':
            return Object.values(doc.assets)
              .filter((a) => a.kind === 'audio')
              .map((a) => ({ value: a.name, label: a.name }));
          case 'CLIP': {
            const clips: string[] = [];
            for (const anim of Object.values(doc.animations)) {
              if (typeof anim.data === 'object' && anim.data !== null) {
                const list = (anim.data as { clips?: Array<{ name?: unknown }> }).clips;
                if (Array.isArray(list)) {
                  for (const c of list) {
                    if (typeof c?.name === 'string') clips.push(c.name);
                  }
                }
              }
            }
            return clips.map((c) => ({ value: c, label: c }));
          }
          case 'STATE': {
            const states: string[] = [];
            for (const anim of Object.values(doc.animations)) {
              if (typeof anim.data === 'object' && anim.data !== null) {
                const list = (anim.data as { states?: Array<{ name?: unknown }> }).states;
                if (Array.isArray(list)) {
                  for (const s of list) {
                    if (typeof s?.name === 'string') states.push(s.name);
                  }
                }
              }
            }
            return states.map((s) => ({ value: s, label: s }));
          }
          case 'TARGET':
          case 'TARGET_ID': {
            return Object.values(doc.nodes)
              .filter((n) => n.type === 'object')
              .map((n) => ({ value: n.name, label: n.name }));
          }
          default:
            return undefined;
        }
      }
      default:
        return undefined;
    }
  };
}
