import { TCP_CONNECT_ERROR_PREFIX } from "@/lib/poll/errors";

export interface ScheduleOptions {
  /** 正常輪詢間隔 */
  intervalMs: number;
  /** 連不上 NPort 時，下一輪提早到這個間隔 */
  connectRetryMs: number;
}

/**
 * 決定下一輪要等多久。
 * 連不上 NPort 的那一輪完全沒有資料，工廠端每隔十幾分鐘會有幾分鐘不通，
 * 所以提早重試，線路一恢復就能讀到；其餘情況維持正常間隔。
 */
export function nextDelayMs(errors: readonly string[], options: ScheduleOptions): number {
  const connectFailed = errors.some((e) => e.startsWith(TCP_CONNECT_ERROR_PREFIX));
  if (!connectFailed) return options.intervalMs;
  return Math.min(options.connectRetryMs, options.intervalMs);
}
