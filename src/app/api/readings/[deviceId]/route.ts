import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase";
import { TABLE } from "@/lib/db-tables";
import { MAX_CHART_POINTS, downsample, parseTrendHours } from "@/lib/trend-range";

export const dynamic = "force-dynamic";

/** Supabase 單次查詢最多回 1000 列，長時間範圍要分頁讀完 */
const PAGE_SIZE = 1000;
const MAX_PAGES = 20;

type Supabase = ReturnType<typeof createServiceClient>;

async function fetchSince<T>(
  supabase: Supabase,
  table: string,
  columns: string,
  idColumn: string,
  id: number,
  since: string
): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const from = page * PAGE_SIZE;
    const { data, error } = await supabase
      .from(table)
      .select(columns)
      .eq(idColumn, id)
      .gte("recorded_at", since)
      .order("recorded_at")
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(`${table}: ${error.message}`);
    const pageRows = (data ?? []) as T[];
    rows.push(...pageRows);
    if (pageRows.length < PAGE_SIZE) break;
  }
  return rows;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ deviceId: string }> }
) {
  const { deviceId } = await params;
  const id = parseInt(deviceId);
  if (isNaN(id) || id < 1 || id > 10) {
    return NextResponse.json({ error: "Invalid device ID" }, { status: 400 });
  }

  const hours = parseTrendHours(request.nextUrl.searchParams.get("hours"));
  const since = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();

  const supabase = createServiceClient();

  try {
    const [dryer, moisture, moistureStatusRes] = await Promise.all([
      fetchSince(
        supabase,
        TABLE.DRYER_READINGS,
        "hot_air_temp, set_temp, status_code, recorded_at",
        "dryer_id",
        id,
        since
      ),
      fetchSince(
        supabase,
        TABLE.MOISTURE_READINGS,
        "moisture_value, grain_temp, recorded_at",
        "meter_id",
        id,
        since
      ),
      supabase
        .from(TABLE.MOISTURE_STATUS)
        .select("moisture_setting, updated_at")
        .eq("meter_id", id)
        .single(),
    ]);

    return NextResponse.json({
      deviceId: id,
      hours,
      dryer: downsample(dryer, MAX_CHART_POINTS),
      moisture: downsample(moisture, MAX_CHART_POINTS),
      moistureSetting: moistureStatusRes.data?.moisture_setting ?? null,
      moistureUpdatedAt: moistureStatusRes.data?.updated_at ?? null,
    });
  } catch (err) {
    console.error("讀取趨勢資料失敗", err);
    return NextResponse.json({ error: "讀取趨勢資料失敗" }, { status: 500 });
  }
}
