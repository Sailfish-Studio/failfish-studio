/**
 * 2D 骨骼动画数据模型（format 'ff.skeleton-2d/2'，存放于 doc.animations；兼容读取 /1）。
 *
 * core 的 AnimationAsset 只做承载（format: string + data: unknown），
 * 本模块按此 schema 定义与校验：validateSkeleton(data) 返回中文错误列表，
 * 面板导入/保存前调用，非法数据拒绝入档。
 *
 * 结构：
 * - bones：静态骨架（相对父骨的初始变换；rotation 单位度，与对象积木一致）
 * - clips：动画片段（关键帧为相对骨架默认 pose 的偏移：x/y/rotation 相加，
 *   scaleX/scaleY 乘以默认 1）
 * - states：状态机（转移条件 when 见 StateTransition；initialStateId 指向初始状态）
 * - parts（v2，可选）：蒙皮部件——对象造型表的第 costumeIndex 个造型绑定到骨骼
 *   （局部偏移相对骨骼位姿），渲染时对象本体造型被部件替换（/1 数据无此字段）
 * - bindings（v2，可选）：骨架绑定到哪些对象节点（一个骨架可绑多个对象）
 */
import type { AnimationAsset, ProjectDoc } from '@failfish-studio/core';

/** 历史格式（v1 数据；只做兼容读取，不再写入） */
export const SKELETON_FORMAT_V1 = 'ff.skeleton-2d/1';

/** 当前写入格式（v2：parts/bindings 蒙皮扩展） */
export const SKELETON_FORMAT = 'ff.skeleton-2d/2';

/** 本模块认领的全部 format（含历史版本） */
export const SKELETON_FORMATS: readonly string[] = [SKELETON_FORMAT_V1, SKELETON_FORMAT];

/** 该 format 是否本模块的骨骼动画（含 /1 历史数据的兼容读取） */
export function isSkeletonFormat(format: string): boolean {
  return SKELETON_FORMATS.includes(format);
}

/** 关键帧缓动（详见 easing.ts） */
export type Easing = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' | 'spring';

export const EASING_NAMES: readonly Easing[] = ['linear', 'easeIn', 'easeOut', 'easeInOut', 'spring'];

/** 静态骨架骨骼（相对父级） */
export interface SkeletonBone {
  id: string;
  name: string;
  parentId: string | null;
  x: number;
  y: number;
  /** 度（0 = 沿父级坐标轴正向） */
  rotation: number;
  /** 骨骼长度（编辑期绘制骨段用；不影响变换复合） */
  length: number;
}

/** 单骨骼轨道上的一个关键帧（相对骨架默认的偏移；省略字段 = 默认值 0 / 1） */
export interface BoneKeyframe {
  /** 毫秒，须 ∈ [0, clip.durationMs] */
  t: number;
  x?: number;
  y?: number;
  rotation?: number;
  scaleX?: number;
  scaleY?: number;
  /** 进入该关键帧的缓动（作用于前一个关键帧 → 本帧的区段） */
  easing: Easing;
}

/** 每骨一条轨道 */
export interface BoneTrack {
  boneId: string;
  keys: BoneKeyframe[];
}

export interface AnimationClip {
  id: string;
  name: string;
  /** 必须 > 0 */
  durationMs: number;
  loop: boolean;
  tracks: BoneTrack[];
}

/** 状态转移条件：
 * - '消息:xxx'  —— sendSignal('xxx') 触发
 * - '完成'      —— 片段播完一轮（loop 片段每轮触发）时触发
 * - '变量:名>数字' / '变量:名<数字' —— 全局变量越阈值时触发（宿主注入读取器）
 */
export interface StateTransition {
  toStateId: string;
  when: string;
  /** 0..1 归一化时间门槛（须播放到片段该比例之后转移才可用） */
  exitTime?: number;
}

export interface AnimationState {
  id: string;
  name: string;
  clipId: string;
  /** 播放倍速（1 = 原速） */
  speed: number;
  transitions: StateTransition[];
}

/** 部件局部偏移（相对绑定骨骼的位姿；rotation 单位度） */
export interface SkeletonPartOffset {
  x: number;
  y: number;
  rotation: number;
  scaleX: number;
  scaleY: number;
}

/**
 * 蒙皮部件（v2）：对象造型表的第 costumeIndex 个造型绑定到骨骼。
 * 渲染时部件世界变换 = 骨骼世界位姿 ∘ offset（运行时 costumeIndex 按对象实际
 * 造型数夹取）；对象的其余部件按 parts 顺序绘制，本体造型不再绘制。
 */
export interface SkeletonPart {
  id: string;
  name: string;
  /** 对象造型表索引（0 起） */
  costumeIndex: number;
  /** 绑定骨骼 id */
  boneId: string;
  offset: SkeletonPartOffset;
  /** 0..1 部件透明度（可选，缺省 1）；有效透明度 = 对象 ghost 映射 alpha × 部件 alpha。alpha ≤ 0 的部件不参与拾取 */
  alpha?: number;
}

/** 骨架绑定（v2）：骨架驱动哪些对象节点（一个骨架可绑多个对象） */
export interface SkeletonBinding {
  nodeId: string;
}

/** 骨骼动画资产数据（AnimationAsset.data；parts/bindings 为 v2 可选字段） */
export interface SkeletonData {
  bones: SkeletonBone[];
  clips: AnimationClip[];
  states: AnimationState[];
  initialStateId: string | null;
  /** v2：蒙皮部件（可选；/1 数据无此字段） */
  parts?: SkeletonPart[];
  /** v2：骨架绑定的对象节点（可选；节点存在性由编辑器侧校验） */
  bindings?: SkeletonBinding[];
}

// ---------- 资产辅助 ----------

/** doc.animations 中属于本模块的资产（含 /1 历史数据） */
export function listSkeletonAssets(doc: ProjectDoc): AnimationAsset[] {
  return Object.values(doc.animations)
    .filter((a) => isSkeletonFormat(a.format))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** 该资产是否本模块的骨骼动画（含 /1 历史数据） */
export function isSkeletonAsset(asset: AnimationAsset): boolean {
  return isSkeletonFormat(asset.format);
}

/** 把 data 窄化为 SkeletonData（不校验内容；结构不符返回 null） */
export function asSkeletonData(data: unknown): SkeletonData | null {
  if (typeof data !== 'object' || data === null) return null;
  const d = data as Partial<SkeletonData>;
  if (!Array.isArray(d.bones) || !Array.isArray(d.clips) || !Array.isArray(d.states)) return null;
  return d as SkeletonData;
}

// ---------- 校验 ----------

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

/**
 * 校验骨骼动画数据，返回中文错误信息列表（空数组 = 通过）。
 * 覆盖：骨骼父引用缺失/成环、clip 时长 > 0、关键帧 t ∈ [0, duration]、
 * 状态 clipId 引用、transition 指向存在状态（状态引用闭环）、初始状态存在；
 * v2 追加：parts 的 boneId 存在 / costumeIndex 非负整数 / offset 有限数值 /
 * alpha（可选）为 0..1 数字、bindings 的 nodeId 非空（节点存在性由编辑器侧在有
 * doc 的地方校验）。
 * /1 数据（无 parts/bindings 字段）不报错。
 */
export function validateSkeleton(data: unknown): string[] {
  const errors: string[] = [];
  if (!isRecord(data)) return ['动画数据必须是对象'];
  if (!Array.isArray(data['bones'])) return ['bones 必须是数组'];
  if (!Array.isArray(data['clips'])) return ['clips 必须是数组'];
  if (!Array.isArray(data['states'])) return ['states 必须是数组'];

  // ---------- 骨骼 ----------
  const boneIds = new Set<string>();
  const boneNames = new Set<string>();
  const bones = data['bones'] as unknown[];
  bones.forEach((raw, i): void => {
    if (!isRecord(raw)) {
      errors.push(`bones[${i}] 必须是对象`);
      return;
    }
    const id = raw['id'];
    const name = raw['name'];
    if (typeof id !== 'string' || id.trim() === '') errors.push(`bones[${i}].id 必须是非空字符串`);
    else if (boneIds.has(id)) errors.push(`骨骼 id 重复: ${id}`);
    else boneIds.add(id);
    if (typeof name !== 'string' || name.trim() === '') errors.push(`bones[${i}].name 必须是非空字符串`);
    else if (boneNames.has(name)) errors.push(`骨骼名重复: ${name}`);
    else boneNames.add(name);
    const parentId = raw['parentId'];
    if (parentId !== null && typeof parentId !== 'string') errors.push(`bones[${i}].parentId 必须是字符串或 null`);
    for (const field of ['x', 'y', 'rotation', 'length'] as const) {
      if (!isFiniteNumber(raw[field])) errors.push(`bones[${i}].${field} 必须是有限数字`);
    }
  });

  // 父引用存在性 + 成环
  const parentOf = new Map<string, string | null>();
  bones.forEach((raw): void => {
    if (isRecord(raw) && typeof raw['id'] === 'string') {
      const p = raw['parentId'];
      parentOf.set(raw['id'], typeof p === 'string' ? p : null);
    }
  });
  for (const [id, parentId] of parentOf) {
    if (parentId !== null && !boneIds.has(parentId)) {
      errors.push(`骨骼「${id}」的父骨骼不存在: ${parentId}`);
    }
  }
  for (const id of parentOf.keys()) {
    const seen = new Set<string>([id]);
    let cursor = parentOf.get(id) ?? null;
    while (cursor !== null) {
      if (seen.has(cursor)) {
        errors.push(`骨骼父链成环: ${id}`);
        break;
      }
      seen.add(cursor);
      cursor = parentOf.get(cursor) ?? null;
    }
  }

  // ---------- 部件（v2 可选；/1 数据无此字段不报错） ----------
  if (data['parts'] !== undefined && data['parts'] !== null) {
    if (!Array.isArray(data['parts'])) {
      errors.push('parts 必须是数组');
    } else {
      const partIds = new Set<string>();
      (data['parts'] as unknown[]).forEach((raw, i): void => {
        if (!isRecord(raw)) {
          errors.push(`parts[${i}] 必须是对象`);
          return;
        }
        const id = raw['id'];
        const label = `部件「${String(raw['name'] ?? id)}」`;
        if (typeof id !== 'string' || id.trim() === '') errors.push(`parts[${i}].id 必须是非空字符串`);
        else if (partIds.has(id)) errors.push(`部件 id 重复: ${id}`);
        else partIds.add(id);
        if (typeof raw['name'] !== 'string' || (raw['name'] as string).trim() === '') {
          errors.push(`parts[${i}].name 必须是非空字符串`);
        }
        const boneId = raw['boneId'];
        if (typeof boneId !== 'string' || !boneIds.has(boneId)) {
          errors.push(`${label}引用了不存在的骨骼: ${String(boneId)}`);
        }
        const costumeIndex = raw['costumeIndex'];
        if (typeof costumeIndex !== 'number' || !Number.isInteger(costumeIndex) || costumeIndex < 0) {
          errors.push(`${label}的 costumeIndex 必须是非负整数`);
        }
        const offset = raw['offset'];
        if (!isRecord(offset)) {
          errors.push(`parts[${i}].offset 必须是对象`);
        } else {
          for (const field of ['x', 'y', 'rotation', 'scaleX', 'scaleY'] as const) {
            if (!isFiniteNumber(offset[field])) {
              errors.push(`${label}的 offset.${field} 必须是有限数字`);
            }
          }
        }
        const alpha = raw['alpha'];
        if (alpha !== undefined && (!isFiniteNumber(alpha) || alpha < 0 || alpha > 1)) {
          errors.push(`${label}的 alpha 必须是 0..1 之间的数字`);
        }
      });
    }
  }

  // ---------- 绑定（v2 可选；节点存在性由编辑器侧校验） ----------
  if (data['bindings'] !== undefined && data['bindings'] !== null) {
    if (!Array.isArray(data['bindings'])) {
      errors.push('bindings 必须是数组');
    } else {
      (data['bindings'] as unknown[]).forEach((raw, i): void => {
        if (!isRecord(raw)) {
          errors.push(`bindings[${i}] 必须是对象`);
          return;
        }
        if (typeof raw['nodeId'] !== 'string' || (raw['nodeId'] as string).trim() === '') {
          errors.push(`bindings[${i}].nodeId 必须是非空字符串`);
        }
      });
    }
  }

  // ---------- 片段 ----------
  const clipIds = new Set<string>();
  const clips = data['clips'] as unknown[];
  clips.forEach((raw, i): void => {
    if (!isRecord(raw)) {
      errors.push(`clips[${i}] 必须是对象`);
      return;
    }
    const id = raw['id'];
    if (typeof id !== 'string' || id.trim() === '') errors.push(`clips[${i}].id 必须是非空字符串`);
    else if (clipIds.has(id)) errors.push(`片段 id 重复: ${id}`);
    else clipIds.add(id);
    if (typeof raw['name'] !== 'string' || (raw['name'] as string).trim() === '') {
      errors.push(`clips[${i}].name 必须是非空字符串`);
    }
    const duration = raw['durationMs'];
    if (!isFiniteNumber(duration) || duration <= 0) errors.push(`片段「${String(raw['name'] ?? id)}」时长必须大于 0（当前 ${String(duration)}）`);
    if (typeof raw['loop'] !== 'boolean') errors.push(`clips[${i}].loop 必须是布尔值`);
    if (!Array.isArray(raw['tracks'])) {
      errors.push(`clips[${i}].tracks 必须是数组`);
      return;
    }
    (raw['tracks'] as unknown[]).forEach((trackRaw, ti): void => {
      if (!isRecord(trackRaw)) {
        errors.push(`clips[${i}].tracks[${ti}] 必须是对象`);
        return;
      }
      const boneId = trackRaw['boneId'];
      if (typeof boneId !== 'string' || !boneIds.has(boneId)) {
        errors.push(`片段「${String(raw['name'] ?? id)}」轨道引用了不存在的骨骼: ${String(boneId)}`);
      }
      if (!Array.isArray(trackRaw['keys'])) {
        errors.push(`clips[${i}].tracks[${ti}].keys 必须是数组`);
        return;
      }
      (trackRaw['keys'] as unknown[]).forEach((keyRaw, ki): void => {
        if (!isRecord(keyRaw)) {
          errors.push(`clips[${i}].tracks[${ti}].keys[${ki}] 必须是对象`);
          return;
        }
        const t = keyRaw['t'];
        if (!isFiniteNumber(t)) {
          errors.push(`片段「${String(raw['name'] ?? id)}」关键帧 t 必须是数字（keys[${ki}]）`);
        } else if (isFiniteNumber(duration) && (t < 0 || t > duration)) {
          errors.push(`片段「${String(raw['name'] ?? id)}」关键帧 t=${t} 超出范围 [0, ${duration}]`);
        }
        for (const field of ['x', 'y', 'rotation', 'scaleX', 'scaleY'] as const) {
          const v = keyRaw[field];
          if (v !== undefined && !isFiniteNumber(v)) {
            errors.push(`片段「${String(raw['name'] ?? id)}」关键帧字段 ${field} 必须是有限数字（keys[${ki}]）`);
          }
        }
        const easing = keyRaw['easing'];
        if (typeof easing !== 'string' || !(EASING_NAMES as readonly string[]).includes(easing)) {
          errors.push(`片段「${String(raw['name'] ?? id)}」关键帧缓动非法: ${String(easing)}（keys[${ki}]）`);
        }
      });
    });
  });

  // ---------- 状态机 ----------
  // 两遍扫描：第一遍收集 id（含判重），第二遍校验引用与转移 ——
  // 转移可指向数组中靠后声明的状态（状态引用闭环：目标必须落在 states 集合内）。
  const stateIds = new Set<string>();
  const states = data['states'] as unknown[];
  for (const raw of states) {
    if (!isRecord(raw)) continue;
    const id = raw['id'];
    if (typeof id !== 'string' || id.trim() === '') continue;
    if (stateIds.has(id)) {
      errors.push(`状态 id 重复: ${id}`);
    } else {
      stateIds.add(id);
    }
  }
  states.forEach((raw, i): void => {
    if (!isRecord(raw)) {
      errors.push(`states[${i}] 必须是对象`);
      return;
    }
    const id = raw['id'];
    if (typeof id !== 'string' || id.trim() === '') errors.push(`states[${i}].id 必须是非空字符串`);
    if (typeof raw['name'] !== 'string' || (raw['name'] as string).trim() === '') {
      errors.push(`states[${i}].name 必须是非空字符串`);
    }
    const clipId = raw['clipId'];
    if (typeof clipId !== 'string' || !clipIds.has(clipId)) {
      errors.push(`状态「${String(raw['name'] ?? id)}」引用了不存在的片段: ${String(clipId)}`);
    }
    if (!isFiniteNumber(raw['speed'])) errors.push(`状态「${String(raw['name'] ?? id)}」的 speed 必须是有限数字`);
    if (!Array.isArray(raw['transitions'])) {
      errors.push(`states[${i}].transitions 必须是数组`);
      return;
    }
    (raw['transitions'] as unknown[]).forEach((trRaw, ti): void => {
      if (!isRecord(trRaw)) {
        errors.push(`states[${i}].transitions[${ti}] 必须是对象`);
        return;
      }
      const to = trRaw['toStateId'];
      if (typeof to !== 'string' || !stateIds.has(to)) {
        errors.push(`状态「${String(raw['name'] ?? id)}」的转移指向不存在的状态: ${String(to)}`);
      }
      const when = trRaw['when'];
      if (typeof when !== 'string' || when.trim() === '') {
        errors.push(`状态「${String(raw['name'] ?? id)}」的转移条件 when 必须是非空字符串`);
      }
      const exitTime = trRaw['exitTime'];
      if (exitTime !== undefined && (!isFiniteNumber(exitTime) || exitTime < 0 || exitTime > 1)) {
        errors.push(`状态「${String(raw['name'] ?? id)}」的转移 exitTime 必须是 0..1 之间的数字`);
      }
    });
  });

  // 初始状态：null / 省略 视为无初始状态；非空字符串必须指向存在状态
  const initial = data['initialStateId'];
  if (initial !== null && initial !== undefined) {
    if (typeof initial !== 'string' || !stateIds.has(initial)) {
      errors.push(`初始状态不存在: ${String(initial)}`);
    }
  }

  return errors;
}

// ---------- 转移条件 when 的解析与拼装 ----------

/** when 字符串的结构化形式（面板编辑用） */
export interface WhenParts {
  kind: '消息' | '完成' | '变量';
  /** '消息' 的信号名 / '变量' 的变量名 */
  name: string;
  /** '变量' 的比较方向 */
  op: '>' | '<';
  /** '变量' 的阈值 */
  threshold: number;
}

/** '消息:xxx' | '完成' | '变量:名字>数字' → WhenParts（无法识别按消息名处理） */
export function parseWhen(when: string): WhenParts {
  if (when === '完成') return { kind: '完成', name: '', op: '>', threshold: 0 };
  if (when.startsWith('消息:')) return { kind: '消息', name: when.slice(3), op: '>', threshold: 0 };
  if (when.startsWith('变量:')) {
    const body = when.slice(3);
    const gt = body.indexOf('>');
    const lt = body.indexOf('<');
    const at = gt >= 0 ? (lt >= 0 ? Math.min(gt, lt) : gt) : lt;
    if (at > 0) {
      const threshold = Number(body.slice(at + 1).trim());
      return {
        kind: '变量',
        name: body.slice(0, at).trim(),
        op: body[at] === '<' ? '<' : '>',
        threshold: Number.isFinite(threshold) ? threshold : 0,
      };
    }
  }
  return { kind: '消息', name: when, op: '>', threshold: 0 };
}

/** WhenParts → when 字符串（parseWhen 的逆） */
export function composeWhen(parts: WhenParts): string {
  switch (parts.kind) {
    case '完成':
      return '完成';
    case '消息':
      return `消息:${parts.name}`;
    case '变量':
      return `变量:${parts.name}${parts.op}${parts.threshold}`;
  }
}

// ---------- 默认骨架 ----------

let seq = 0;
const localId = (prefix: string): string => {
  seq = (seq + 1) % 0x10000;
  return `ff_${prefix}_${Date.now().toString(16).slice(-6)}${seq.toString(16)}`;
};

/** 生成新 id（bones/clips/states/parts） */
export const makeBoneId = (): string => localId('bone');
export const makeClipId = (): string => localId('clip');
export const makeStateId = (): string => localId('state');
export const makeAnimationId = (): string => localId('anim');
export const makePartId = (): string => localId('part');

/**
 * 示例骨架：root（躯干根）→ arm（上臂）→ hand（下臂），
 * 附一个「待机」呼吸片段与「待机 ⇄ 挥手」状态机，可直接运行。
 */
export function createDefaultSkeleton(): SkeletonData {
  const rootId = makeBoneId();
  const armId = makeBoneId();
  const handId = makeBoneId();
  const idleId = makeClipId();
  const idleStateId = makeStateId();
  const waveStateId = makeStateId();
  return {
    bones: [
      { id: rootId, name: 'root', parentId: null, x: 0, y: 0, rotation: 0, length: 60 },
      { id: armId, name: 'arm', parentId: rootId, x: 0, y: 60, rotation: 0, length: 50 },
      { id: handId, name: 'hand', parentId: armId, x: 0, y: 50, rotation: 0, length: 40 },
    ],
    clips: [
      {
        id: idleId,
        name: '待机',
        durationMs: 1000,
        loop: true,
        tracks: [
          {
            boneId: armId,
            keys: [
              { t: 0, rotation: 0, easing: 'easeInOut' },
              { t: 500, rotation: 8, easing: 'easeInOut' },
              { t: 1000, rotation: 0, easing: 'easeInOut' },
            ],
          },
        ],
      },
    ],
    states: [
      { id: idleStateId, name: '待机', clipId: idleId, speed: 1, transitions: [{ toStateId: waveStateId, when: '消息:挥手' }] },
      { id: waveStateId, name: '挥手', clipId: idleId, speed: 2, transitions: [{ toStateId: idleStateId, when: '完成' }] },
    ],
    initialStateId: idleStateId,
  };
}
