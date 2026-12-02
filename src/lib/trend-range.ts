// 趨勢圖的時間範圍：選項、參數驗證、座標軸時間格式、資料抽稀。

export interface TrendRange {
  label: string;
  hours: number;
}

export const TREND_RANGES: readonly TrendRange[] = [
  { label: "24 小時", hours: 24 },
  { label: "3 天", hours: 72 },
  { label: "7 天", hours: 168 },
  { label: "30 天", hours: 720 },
];

export const DEFAULT_TREND_HOURS = 24;

/** 圖表一次最多畫這麼多點；30 天的原始讀數有幾千筆，手機畫不動也看不出差別 */
export const MAX_CHART_POINTS = 600;

const DISPLAY_TIME_ZONE = "Asia/Taipei";
const ONE_DAY_HOURS = 24;
const THREE_DAYS_HOURS = 72;

export function parseTrendHours(raw: string | null): number {
  const hours = Number(raw);
  return TREND_RANGES.some((r) => r.hours === hours) ? hours : DEFAULT_TREND_HOURS;
}

function parts(iso: string): Record<string, string> {
  const formatted = new Intl.DateTimeFormat("en-US", {
    timeZone: DISPLAY_TIME_ZONE,
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(iso));
  return Object.fromEntries(formatted.map((p) => [p.type, p.value]));
}

export function formatAxisTime(iso: string, rangeHours: number): string {
  const p = parts(iso);
  const clock = `${p.hour}:${p.minute}`;
  const date = `${p.month}/${p.day}`;
  if (rangeHours <= ONE_DAY_HOURS) return clock;
  if (rangeHours <= THREE_DAYS_HOURS) return `${date} ${clock}`;
  return date;
}

/** 平均抽樣到最多 maxPoints 筆，固定保留第一筆和最後一筆。不改動輸入。 */
export function downsample<T>(rows: readonly T[], maxPoints: number): T[] {
  if (rows.length <= maxPoints || maxPoints < 2) return [...rows];
  const step = (rows.length - 1) / (maxPoints - 1);
  return Array.from({ length: maxPoints }, (_, i) => rows[Math.round(i * step)]);
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** Asia/Taipei 固定 UTC+8，沒有日光節約時間 */
const DISPLAY_UTC_OFFSET_MS = 8 * HOUR_MS;
const MAX_DAY_TICKS = 8;

/**
 * 橫軸刻度的位置。
 * 超過 3 天的範圍只顯示日期，交給圖表自動排刻度會出現兩個相同的日期，
 * 所以改成固定放在每天的當地午夜，太多就每隔幾天放一個。
 * 3 天以內回傳 undefined，由圖表自己排。
 */
export function axisTicks(
  startMs: number,
  endMs: number,
  rangeHours: number
): number[] | undefined {
  if (rangeHours <= THREE_DAYS_HOURS) return undefined;

  const firstMidnight =
    Math.ceil((startMs + DISPLAY_UTC_OFFSET_MS) / DAY_MS) * DAY_MS - DISPLAY_UTC_OFFSET_MS;
  const midnights: number[] = [];
  for (let t = firstMidnight; t <= endMs; t += DAY_MS) midnights.push(t);

  const step = Math.ceil(midnights.length / MAX_DAY_TICKS);
  const lastIndex = midnights.length - 1;
  return midnights.filter((_, i) => (lastIndex - i) % step === 0);
}
