// 從歷史讀數回推烘乾批次。純函式，不碰資料庫。

export interface DryerReading {
  status_code: number | null;
  recorded_at: string;
}

export interface MoistureReading {
  moisture_value: number | null;
  grain_type: number | null;
  recorded_at: string;
}

export interface InferredBatch {
  startedAt: string;
  endedAt: string | null;
  durationMinutes: number | null;
  initialMoisture: number | null;
  finalMoisture: number | null;
  grainType: number | null;
  isActive: boolean;
}

export interface InferOptions {
  /** 兩筆讀數相隔超過這段時間，就視為資料中斷，批次在中斷前結束 */
  maxGapMs: number;
  /** 水分讀數離批次起點／終點多近才算數 */
  moistureWindowMs: number;
  /** 少於這麼多筆「乾燥中」讀數的批次視為雜訊 */
  minDryingReadings: number;
}

export const DEFAULT_INFER_OPTIONS: InferOptions = {
  maxGapMs: 3 * 60 * 60 * 1000,
  moistureWindowMs: 30 * 60 * 1000,
  minDryingReadings: 2,
};

const DRYING_STATUSES: ReadonlySet<number> = new Set([0x06, 0x07]);
/** 讀不到（0xFF）或乾燥暫停（0x09）：不算乾燥，也不算結束 */
const HOLD_STATUSES: ReadonlySet<number> = new Set([0x09, 0xff]);

interface Timed<T> {
  ms: number;
  row: T;
}

interface OpenBatch {
  startMs: number;
  lastDryingMs: number;
  dryingReadings: number;
}

function toTimed<T extends { recorded_at: string }>(rows: readonly T[]): Timed<T>[] {
  return rows
    .map((row) => ({ ms: Date.parse(row.recorded_at), row }))
    .filter((t) => !Number.isNaN(t.ms))
    .sort((a, b) => a.ms - b.ms);
}

function closestMoisture(
  moistures: readonly Timed<MoistureReading>[],
  targetMs: number,
  windowMs: number
): MoistureReading | null {
  let best: Timed<MoistureReading> | null = null;
  for (const m of moistures) {
    if (m.row.moisture_value === null) continue;
    const distance = Math.abs(m.ms - targetMs);
    if (distance > windowMs) continue;
    if (best === null || distance < Math.abs(best.ms - targetMs)) best = m;
  }
  return best?.row ?? null;
}

export function inferBatches(
  dryerReadings: readonly DryerReading[],
  moistureReadings: readonly MoistureReading[],
  options: InferOptions = DEFAULT_INFER_OPTIONS
): InferredBatch[] {
  const readings = toTimed(dryerReadings);
  const moistures = toTimed(moistureReadings);
  const batches: InferredBatch[] = [];

  const build = (open: OpenBatch, endMs: number | null): void => {
    if (open.dryingReadings < options.minDryingReadings) return;
    const initial = closestMoisture(moistures, open.startMs, options.moistureWindowMs);
    const final = endMs === null ? null : closestMoisture(moistures, endMs, options.moistureWindowMs);
    batches.push({
      startedAt: new Date(open.startMs).toISOString(),
      endedAt: endMs === null ? null : new Date(endMs).toISOString(),
      durationMinutes: endMs === null ? null : Math.round((endMs - open.startMs) / 60_000),
      initialMoisture: initial?.moisture_value ?? null,
      finalMoisture: final?.moisture_value ?? null,
      grainType: initial?.grain_type ?? final?.grain_type ?? null,
      isActive: endMs === null,
    });
  };

  let open = null as OpenBatch | null;
  let previousMs: number | null = null;

  for (const { ms, row } of readings) {
    const status = row.status_code ?? 0xff;

    if (open !== null && previousMs !== null && ms - previousMs > options.maxGapMs) {
      build(open, open.lastDryingMs);
      open = null;
    }
    previousMs = ms;

    if (DRYING_STATUSES.has(status)) {
      open =
        open === null
          ? { startMs: ms, lastDryingMs: ms, dryingReadings: 1 }
          : { ...open, lastDryingMs: ms, dryingReadings: open.dryingReadings + 1 };
      continue;
    }
    if (open === null || HOLD_STATUSES.has(status)) continue;

    build(open, ms);
    open = null;
  }

  if (open !== null) build(open, null);
  return batches;
}
