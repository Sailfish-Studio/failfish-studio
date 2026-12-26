/**
 * 工作区脚本级注释（便签）。
 * v1 简化：数据不进工程文档，按 projectId 存 localStorage（doc 结构不可变）。
 * 失效场景（清缓存/换设备）便签丢失——报告已注明。
 */

export interface WorkspaceNote {
  scriptId: string;
  text: string;
  /** 工作区坐标（与脚本同坐标系） */
  x: number;
  y: number;
}

export type NoteMap = Record<string, WorkspaceNote>;

const PREFIX = 'ff-ws-notes-';

export function loadNotes(projectId: string): NoteMap {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(PREFIX + projectId);
    if (raw === null) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return {};
    const out: NoteMap = {};
    for (const [scriptId, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v !== 'object' || v === null) continue;
      const note = v as Record<string, unknown>;
      if (
        typeof note.text === 'string' &&
        typeof note.x === 'number' &&
        typeof note.y === 'number' &&
        Number.isFinite(note.x) &&
        Number.isFinite(note.y)
      ) {
        out[scriptId] = { scriptId, text: note.text, x: note.x, y: note.y };
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function saveNotes(projectId: string, notes: NoteMap): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(PREFIX + projectId, JSON.stringify(notes));
  } catch {
    // 私密模式等写入失败：内存态仍生效
  }
}
