import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase";
import { TABLE } from "@/lib/db-tables";
import {
  calculateFreshDryingEstimate,
  type MoisturePoint,
  type DryingEstimate,
} from "@/lib/drying-estimate";

export const dynamic = "force-dynamic";

const HOURS_WINDOW = 24;

export interface EstimateResponse {
  estimates: Record<number, DryingEstimate>;
}

export async function GET() {
  const supabase = createServiceClient();
  const since = new Date(
    Date.now() - HOURS_WINDOW * 60 * 60 * 1000
  ).toISOString();

  const [settingsRes, readingsRes] = await Promise.all([
    supabase
      .from(TABLE.MOISTURE_STATUS)
      .select("meter_id, moisture_setting, updated_at")
      .order("meter_id"),
    supabase
      .from(TABLE.MOISTURE_READINGS)
      .select("meter_id, moisture_value, recorded_at")
      .not("moisture_value", "is", null)
      .gte("recorded_at", since)
      .order("recorded_at"),
  ]);

  const statusMap = new Map(
    (settingsRes.data ?? []).map((m) => [
      m.meter_id as number,
      {
        target: m.moisture_setting as number | null,
        updatedAt: m.updated_at as string | null,
      },
    ])
  );
  const nowMs = Date.now();

  const readingsByDevice = new Map<number, MoisturePoint[]>();
  for (const r of readingsRes.data ?? []) {
    const id = r.meter_id as number;
    const arr = readingsByDevice.get(id) ?? [];
    arr.push({
      timestamp: new Date(r.recorded_at).getTime(),
      moisture: r.moisture_value as number,
    });
    readingsByDevice.set(id, arr);
  }

  const estimates: Record<number, DryingEstimate> = {};

  for (const [meterId, points] of readingsByDevice) {
    const status = statusMap.get(meterId);
    if (!status) continue;

    // 水分計超過 30 分鐘沒更新時不推估，避免用舊水分算出預計完成時間
    const estimate = calculateFreshDryingEstimate(
      points,
      status.target,
      status.updatedAt,
      nowMs
    );
    if (estimate) {
      estimates[meterId] = estimate;
    }
  }

  return NextResponse.json({ estimates });
}
