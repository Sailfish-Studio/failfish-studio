/** 全局 id 生成（浏览器/Bun 通用）。 */

const hex = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID().replace(/-/g, '')
    : Math.random().toString(16).slice(2).padEnd(12, '0') + Date.now().toString(16);

export function newId(prefix: string): string {
  return `ff_${prefix}_${hex().slice(0, 10)}`;
}

export const makeNodeId = (): string => newId('node');
export const makeBlockId = (): string => newId('blk');
export const makeScriptId = (): string => newId('scpt');
export const makeAssetId = (): string => newId('ast');
export const makeVariableId = (): string => newId('var');
export const makeListId = (): string => newId('list');
export const makeBroadcastId = (): string => newId('bc');
export const makeProjectId = (): string => newId('proj');
