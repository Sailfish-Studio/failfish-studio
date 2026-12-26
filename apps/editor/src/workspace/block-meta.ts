/** opcode → 定义/主色的统一解析入口（走编辑器全局 hub 单例）。 */
import type { BlockClassDefinition, BlockDefinition } from '@failfish-studio/core';
import { getHub } from '../services/hub';

export interface ResolvedBlock {
  readonly def: BlockDefinition;
  readonly classDef: BlockClassDefinition;
}

export function resolveBlockDef(opcode: string): ResolvedBlock | null {
  const hub = getHub();
  const resolved = hub.blockClasses.resolveOpcode(opcode);
  if (resolved === undefined) return null;
  const classDef = hub.blockClasses.getResolved(resolved.classId)?.def;
  if (classDef === undefined) return null;
  return { def: resolved.def, classDef };
}

export function getDefOf(opcode: string): BlockDefinition | undefined {
  return getHub().blockClasses.resolveOpcode(opcode)?.def;
}

export function getClassColor(classId: string): string {
  return getHub().blockClasses.getResolved(classId)?.def.color ?? '';
}

export function getOwnerClassOf(opcode: string): string | undefined {
  return getHub().blockClasses.resolveOpcode(opcode)?.classId;
}
