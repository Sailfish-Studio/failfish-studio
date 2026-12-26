/**
 * 类库服务契约与安全访问层。
 *
 * 类库只允许 import core，engine/editor 的能力（音频、舞台控制）由宿主经 VM 的
 * 服务定位器注入：`vm.getService(key)`（core VirtualMachine 提供；门面类型
 * VMFacade 暂未声明该成员，这里用结构收窄安全访问，见 VMRuntimeExtras）。
 *
 * 服务拿不到（编辑器未注入 / SSR / 测试环境）时：每库每 key console.warn 一次，
 * 之后安全 no-op —— 积木实现绝不抛异常。
 */
import type { BlockContext, TargetApi, VMFacade, Value } from '@failfish-studio/core';
import { toNumber } from '@failfish-studio/core';

// ---------- 服务契约（两个类库共用；宿主侧实现注入） ----------

/** 播放句柄：stop 幂等停止；done 在播放自然结束或被停止后兑现 */
export interface AudioHandle {
  stop(): void;
  done: Promise<void>;
}

/** 'audio' 服务：声音类积木的宿主能力（AudioEngine 侧桥接实现） */
export interface AudioService {
  /**
   * 播放一段声音。参数为声音下拉值（工程 doc.assets 中 kind='audio' 的资源名），
   * 由服务实现负责解析为实际音频数据。返回 null 表示无法播放（如资源缺失）。
   */
  play(assetId: string, opts?: { loop?: boolean }): AudioHandle | null;
  stopAll(): void;
  /** 音量 0..100 */
  setVolume?(v: number): void;
  volume?(): number;
}

/** 'stage' 服务：舞台/背景与造型元数据（渲染器侧桥接实现） */
export interface StageService {
  setBackdropColor(color: string): void;
  getBackdropColor?(): string;
  /** 造型显示尺寸（世界单位）；供「碰到边缘就反弹」计算边缘 */
  getCostumeSize?(target: TargetApi): { width: number; height: number };
  /**
   * 造型名。缺省 index = 目标当前造型；显式传 index 用于按名查找
   * （TargetApi 只有 costumeIndex 数字，造型名单不在积木上下文中）。
   * 越界（无该造型）返回 undefined。
   */
  costumeName?(target: TargetApi, index?: number): string | undefined;
}

// ---------- VM 门面扩展（结构收窄，不用 any） ----------

/**
 * VMFacade 之外、由 core VirtualMachine 实际提供的运行时扩展。
 * services/getService：服务定位器；stageWidth/stageHeight：舞台逻辑尺寸；
 * pointerDown：指针按下状态。均可能不存在（自定义宿主），访问时兜底。
 */
interface VMRuntimeExtras {
  getService?(key: string): unknown;
  readonly services?: ReadonlyMap<string, unknown>;
  readonly stageWidth?: number;
  readonly stageHeight?: number;
  readonly pointerDown?: boolean;
}

type VMWithExtras = VMFacade & VMRuntimeExtras;

function withExtras(vm: VMFacade): VMWithExtras {
  return vm as VMWithExtras;
}

/** 服务查找：优先 getService<T>(key)，回退 services Map */
function lookup(vm: VMWithExtras, key: string): unknown {
  if (typeof vm.getService === 'function') return vm.getService(key);
  const map = vm.services;
  if (map !== undefined) return map.get(key);
  return undefined;
}

// ---------- 一次性告警（每库每 key 一次） ----------

const warned = new Set<string>();

function warnOnce(key: string): void {
  if (warned.has(key)) return;
  warned.add(key);
  console.warn(`[lib-2d-essentials] 服务 "${key}" 不可用，相关积木将安全跳过`);
}

// ---------- 类型化服务读取 ----------

export function getAudioService(ctx: BlockContext): AudioService | undefined {
  const raw = lookup(withExtras(ctx.vm), 'audio');
  if (raw === undefined) {
    warnOnce('audio');
    return undefined;
  }
  const s = raw as Partial<AudioService>;
  if (typeof s.play !== 'function' || typeof s.stopAll !== 'function') {
    warnOnce('audio');
    return undefined;
  }
  return s as AudioService;
}

export function getStageService(ctx: BlockContext): StageService | undefined {
  const raw = lookup(withExtras(ctx.vm), 'stage');
  if (raw === undefined) {
    warnOnce('stage');
    return undefined;
  }
  const s = raw as Partial<StageService>;
  if (typeof s.setBackdropColor !== 'function') {
    warnOnce('stage');
    return undefined;
  }
  return s as StageService;
}

/** 舞台逻辑尺寸（VirtualMachine.stageWidth/stageHeight；缺省 480×360 与核心一致） */
export function stageSize(ctx: BlockContext): { width: number; height: number } {
  const vm = withExtras(ctx.vm);
  return { width: vm.stageWidth ?? 480, height: vm.stageHeight ?? 360 };
}

/** 指针（鼠标/触摸）是否按下（VirtualMachine.pointerDown；不支持时 false） */
export function isPointerDown(ctx: BlockContext): boolean {
  return withExtras(ctx.vm).pointerDown ?? false;
}

// ---------- 数值兜底 ----------

/** 转数字并把 NaN / Infinity 收敛为 fallback（块实现绝不产生 NaN 状态） */
export function toFinite(value: Value | undefined, fallback: number): number {
  const n = toNumber(value ?? 0);
  return Number.isFinite(n) ? n : fallback;
}
