/**
 * 导出产物体积预算检查。
 * 预算数值见仓库根 budgets.json（gz 前体积）；本函数只做字节 → KB 的阈值判定。
 */

export interface ExportBudgetResult {
  /** 是否在预算内（bytes ≤ budgetKb × 1024） */
  ok: boolean;
  /** 实际体积（KB，保留 1 位小数） */
  sizeKb: number;
}

/** 检查导出产物是否在体积预算内（budgetKb 单位 KB，gz 前体积）。 */
export function checkExportBudget(bytes: Uint8Array, budgetKb: number): ExportBudgetResult {
  const sizeKb = Math.round((bytes.length / 1024) * 10) / 10;
  return {
    ok: bytes.length <= budgetKb * 1024,
    sizeKb,
  };
}
