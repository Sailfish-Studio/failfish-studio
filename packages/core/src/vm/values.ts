/**
 * Scratch 风格值语义（纯函数）：
 * - 弱类型转换（数字 / 字符串 / 布尔）
 * - 数字比较优先，字符串按不区分大小写的字典序
 * - 相等性遵循同一规则（'10' 与 10 相等，'abc' 与 'ABC' 相等）
 */
import type { Value } from '../project/model';

/**
 * 转为数字：number 原样（含 NaN/Infinity）；true→1、false→0；
 * 字符串先去首尾空白，空串→0，可解析则返回（'3.5'→3.5），不可解析为 NaN。
 */
export function toNumber(value: Value): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  const trimmed = value.trim();
  if (trimmed === '') return 0;
  return Number(trimmed);
}

/** 数字显示格式：接近整数的浮点误差归整（0.30000000000000004 保持原样） */
export function formatNumber(n: number): string {
  if (Number.isNaN(n)) return 'NaN';
  if (!Number.isFinite(n)) return n > 0 ? 'Infinity' : '-Infinity';
  const rounded = Math.round(n);
  if (Math.abs(n - rounded) < 1e-9) return String(rounded);
  return String(n);
}

/** 转为字符串：布尔 'true'/'false'；数字按 Scratch 风格格式化 */
export function toString(value: Value): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return formatNumber(value);
}

/** 转为布尔：仅字符串 'true'（不区分大小写）为真；数字 0/NaN 为假，其余为真 */
export function toBool(value: Value): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') return value.toLowerCase() === 'true';
  return value !== 0 && !Number.isNaN(value);
}

/** 是否可按数字解释（布尔不算；非空且可完整解析的字符串算） */
export function isNumericValue(value: Value): boolean {
  if (typeof value === 'number') return !Number.isNaN(value);
  if (typeof value === 'boolean') return false;
  const trimmed = value.trim();
  return trimmed !== '' && !Number.isNaN(Number(trimmed));
}

/**
 * 比较：双方都可按数字解释时按数字比较，否则按不区分大小写的字符串字典序。
 * 返回 -1 / 0 / 1。
 */
export function compareValues(a: Value, b: Value): number {
  if (isNumericValue(a) && isNumericValue(b)) {
    const na = toNumber(a);
    const nb = toNumber(b);
    if (na < nb) return -1;
    if (na > nb) return 1;
    return 0;
  }
  const sa = toString(a).toLowerCase();
  const sb = toString(b).toLowerCase();
  if (sa < sb) return -1;
  if (sa > sb) return 1;
  return 0;
}

/** Scratch 风格相等：数值相等或（不区分大小写）字符串相等 */
export function equality(a: Value, b: Value): boolean {
  return compareValues(a, b) === 0;
}
