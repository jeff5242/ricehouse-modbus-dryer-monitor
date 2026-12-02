/**
 * 從歷史讀數回推烘乾批次，補進 rhm_drying_batches。
 *
 * 用法：
 *   npx tsx --env-file=.env.local scripts/backfill-batches.mts            # 只試算，不寫入
 *   npx tsx --env-file=.env.local scripts/backfill-batches.mts --apply    # 寫入
 *
 * 可以重複執行：同一台機器、開始時間相差 30 分鐘內已有批次，就跳過。
 */
import { inferBatches, type DryerReading, type InferredBatch, type MoistureReading } from "../src/lib/batches/infer-batches";
import { GRAIN_TYPES } from "../src/lib/modbus/constants";

const PAGE_SIZE = 1000;
const DEVICE_IDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const DUPLICATE_WINDOW_MS = 30 * 60 * 1000;
const BATCH_TABLE = "rhm_drying_batches";

const baseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!baseUrl || !key) {
  process.stderr.write("缺少 NEXT_PUBLIC_SUPABASE_URL 或 SUPABASE_SERVICE_ROLE_KEY\n");
  process.exit(1);
}
const apply = process.argv.includes("--apply");
const headers = { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };

async function fetchAll<T>(path: string): Promise<T[]> {
  const rows: T[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const res = await fetch(`${baseUrl}/rest/v1/${path}&limit=${PAGE_SIZE}&offset=${offset}`, { headers });
    if (!res.ok) throw new Error(`讀取失敗 ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const page = (await res.json()) as T[];
    rows.push(...page);
    if (page.length < PAGE_SIZE) return rows;
  }
}

function toRow(dryerId: number, b: InferredBatch): Record<string, unknown> {
  return {
    dryer_id: dryerId,
    started_at: b.startedAt,
    ended_at: b.endedAt,
    initial_moisture: b.initialMoisture,
    final_moisture: b.finalMoisture,
    target_moisture: null,
    grain_type: b.grainType,
    grain_type_name: b.grainType === null ? null : (GRAIN_TYPES[b.grainType] ?? null),
    duration_minutes: b.durationMinutes,
    is_active: b.isActive,
  };
}

function out(line: string): void {
  process.stdout.write(`${line}\n`);
}

const tableCheck = await fetch(`${baseUrl}/rest/v1/${BATCH_TABLE}?select=id&limit=1`, { headers });
const tableExists = tableCheck.ok;
out(`資料表 ${BATCH_TABLE}：${tableExists ? "存在" : `不存在（HTTP ${tableCheck.status}）`}`);
if (apply && !tableExists) {
  process.stderr.write("資料表不存在，不能寫入。\n");
  process.exit(1);
}

let total = 0;
let inserted = 0;
let skipped = 0;

for (const id of DEVICE_IDS) {
  const [dryer, moisture] = await Promise.all([
    fetchAll<DryerReading>(`rhm_dryer_readings?select=status_code,recorded_at&dryer_id=eq.${id}&order=id.asc`),
    fetchAll<MoistureReading>(`rhm_moisture_readings?select=moisture_value,grain_type,recorded_at&meter_id=eq.${id}&order=id.asc`),
  ]);
  const batches = inferBatches(dryer, moisture);
  total += batches.length;

  const existing = tableExists
    ? await fetchAll<{ started_at: string }>(`${BATCH_TABLE}?select=started_at&dryer_id=eq.${id}&order=id.asc`)
    : [];
  const existingMs = existing.map((e) => Date.parse(e.started_at));
  const fresh = batches.filter(
    (b) => !existingMs.some((ms) => Math.abs(ms - Date.parse(b.startedAt)) <= DUPLICATE_WINDOW_MS)
  );
  skipped += batches.length - fresh.length;

  const durations = batches.flatMap((b) => (b.durationMinutes === null ? [] : [b.durationMinutes]));
  const withMoisture = batches.filter((b) => b.initialMoisture !== null && b.finalMoisture !== null).length;
  out(
    `${id} 號：讀數 ${dryer.length} 筆 → 批次 ${batches.length} 個` +
      (batches.length > 0
        ? `（${batches[0].startedAt.slice(0, 10)} 至 ${batches[batches.length - 1].startedAt.slice(0, 10)}，` +
          `時長 ${Math.min(...durations)}–${Math.max(...durations)} 分，起訖水分都有 ${withMoisture} 個，進行中 ${batches.filter((b) => b.isActive).length} 個）`
        : "")
  );

  if (apply && fresh.length > 0) {
    const res = await fetch(`${baseUrl}/rest/v1/${BATCH_TABLE}`, {
      method: "POST",
      headers: { ...headers, Prefer: "return=minimal" },
      body: JSON.stringify(fresh.map((b) => toRow(id, b))),
    });
    if (!res.ok) throw new Error(`寫入失敗 ${res.status}: ${(await res.text()).slice(0, 200)}`);
    inserted += fresh.length;
  }
  if (process.argv.includes("--list")) {
    for (const b of batches) {
      out(`   ${b.startedAt.slice(0, 16)} → ${b.endedAt?.slice(0, 16) ?? "進行中"}  ${b.durationMinutes ?? "-"} 分  ${b.initialMoisture ?? "-"}% → ${b.finalMoisture ?? "-"}%`);
    }
  }
}

out(`合計 ${total} 個批次；已存在而跳過 ${skipped} 個；${apply ? `寫入 ${inserted} 個` : "試算模式，沒有寫入"}`);
