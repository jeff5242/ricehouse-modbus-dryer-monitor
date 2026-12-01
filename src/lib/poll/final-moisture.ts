/** 水分計狀態超過這段時間沒更新，就視為沒有資料。正常每 5–15 分鐘會更新一次。 */
export const MOISTURE_STALE_MS = 30 * 60 * 1000;

export const NO_MOISTURE_DATA_TEXT = "水分計無資料";

export interface MoistureStatusSnapshot {
  last_moisture_value: number | null;
  updated_at: string | null;
}

/**
 * 只在水分計最近有成功讀到時才回傳水分值。
 * 水分計基板不回應時，資料庫裡留著的是很久以前的值，不能當成這一批的水分。
 */
export function resolveFreshMoisture(
  status: MoistureStatusSnapshot | null | undefined,
  nowMs: number,
  maxAgeMs: number = MOISTURE_STALE_MS
): number | null {
  if (!status || status.last_moisture_value === null || !status.updated_at) return null;
  const updatedMs = Date.parse(status.updated_at);
  if (Number.isNaN(updatedMs)) return null;
  return nowMs - updatedMs <= maxAgeMs ? status.last_moisture_value : null;
}

export function formatFinalMoisture(value: number | null): string {
  return value === null ? NO_MOISTURE_DATA_TEXT : `${value}%`;
}
