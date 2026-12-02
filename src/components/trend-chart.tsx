"use client";

import { useEffect, useState } from "react";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  ReferenceLine,
} from "recharts";
import {
  calculateFreshDryingEstimate,
  type DryingEstimate,
  type MoisturePoint,
} from "@/lib/drying-estimate";
import {
  DEFAULT_TREND_HOURS,
  TREND_RANGES,
  axisTicks,
  formatAxisTime,
} from "@/lib/trend-range";
import {
  NO_MOISTURE_DATA_TEXT,
  batchMoistureText,
  isMoistureStale,
} from "@/lib/poll/final-moisture";

/** 烘乾推估只看最新一筆資料往前這段時間的水分，不受選到的時間範圍影響 */
const ESTIMATE_WINDOW_MS = 24 * 60 * 60 * 1000;

interface DryerReading {
  hot_air_temp: number | null;
  set_temp: number | null;
  status_code: number;
  recorded_at: string;
}

interface MoistureReading {
  moisture_value: number | null;
  grain_temp: number | null;
  recorded_at: string;
}

interface ChartData {
  timestamp: number;
  hotAirTemp: number | null;
  setTemp: number | null;
  moistureValue: number | null;
  grainTemp: number | null;
}

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("zh-TW", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function mergeReadings(
  dryer: DryerReading[],
  moisture: MoistureReading[]
): ChartData[] {
  const map = new Map<string, ChartData>();

  for (const d of dryer) {
    const key = d.recorded_at.slice(0, 16);
    map.set(key, {
      timestamp: new Date(d.recorded_at).getTime(),
      hotAirTemp: d.hot_air_temp,
      setTemp: d.set_temp,
      moistureValue: null,
      grainTemp: null,
    });
  }

  for (const m of moisture) {
    const key = m.recorded_at.slice(0, 16);
    const existing = map.get(key);
    if (existing) {
      existing.moistureValue = m.moisture_value;
      existing.grainTemp = m.grain_temp;
    } else {
      map.set(key, {
        timestamp: new Date(m.recorded_at).getTime(),
        hotAirTemp: null,
        setTemp: null,
        moistureValue: m.moisture_value,
        grainTemp: m.grain_temp,
      });
    }
  }

  return Array.from(map.values()).sort((a, b) => a.timestamp - b.timestamp);
}

interface BatchRecord {
  id: number;
  started_at: string;
  ended_at: string | null;
  initial_moisture: number | null;
  final_moisture: number | null;
  target_moisture: number | null;
  grain_type_name: string | null;
  duration_minutes: number | null;
  is_active: boolean;
}

function formatDuration(minutes: number | null): string {
  if (minutes === null) return "--";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h > 0) return `${h}小時${m}分`;
  return `${m}分鐘`;
}

function formatBatchDate(iso: string): string {
  return new Date(iso).toLocaleString("zh-TW", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

type TabKey = "chart" | "batches";

interface TrendChartProps {
  deviceId: number;
  onClose: () => void;
}

export function TrendChart({ deviceId, onClose }: TrendChartProps) {
  const [data, setData] = useState<ChartData[]>([]);
  const [moistureSetting, setMoistureSetting] = useState<number | null>(null);
  const [moistureUpdatedAt, setMoistureUpdatedAt] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [batches, setBatches] = useState<BatchRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [hours, setHours] = useState(DEFAULT_TREND_HOURS);
  const [tab, setTab] = useState<TabKey>("chart");
  const [view, setView] = useState<"all" | "temp" | "moisture" | "grain">(
    "all"
  );

  useEffect(() => {
    let cancelled = false;
    async function fetchBatches() {
      try {
        const res = await fetch(`/api/batches/${deviceId}?limit=20`);
        const json = await res.json();
        if (!cancelled) setBatches(json.batches ?? []);
      } catch {
        if (!cancelled) setBatches([]);
      }
    }
    fetchBatches();
    return () => {
      cancelled = true;
    };
  }, [deviceId]);

  useEffect(() => {
    let cancelled = false;
    async function fetchReadings() {
      setRefreshing(true);
      try {
        const res = await fetch(`/api/readings/${deviceId}?hours=${hours}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (cancelled) return;
        setData(mergeReadings(json.dryer ?? [], json.moisture ?? []));
        setMoistureSetting(json.moistureSetting ?? null);
        setMoistureUpdatedAt(json.moistureUpdatedAt ?? null);
        setNowMs(Date.now());
        setLoadError(false);
      } catch {
        if (!cancelled) setLoadError(true);
      } finally {
        if (!cancelled) {
          setRefreshing(false);
          setLoading(false);
        }
      }
    }
    fetchReadings();
    return () => {
      cancelled = true;
    };
  }, [deviceId, hours]);

  if (loading) {
    return (
      <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center">
        <div className="bg-white rounded-xl p-6 text-center">
          <div className="text-gray-500">載入中...</div>
        </div>
      </div>
    );
  }

  const latestTimestamp = data.length > 0 ? data[data.length - 1].timestamp : 0;
  const estimateSince = latestTimestamp - ESTIMATE_WINDOW_MS;
  const moisturePoints: MoisturePoint[] = data
    .filter(
      (d): d is ChartData & { moistureValue: number } =>
        d.moistureValue !== null && d.timestamp >= estimateSince
    )
    .map((d) => ({ timestamp: d.timestamp, moisture: d.moistureValue }));

  // 水分計超過 30 分鐘沒更新時，留下來的讀數是舊的，不拿來推估
  const moistureStale = isMoistureStale(moistureUpdatedAt, nowMs);
  const estimate: DryingEstimate | null = calculateFreshDryingEstimate(
    moisturePoints,
    moistureSetting,
    moistureUpdatedAt,
    nowMs
  );

  const LABELS: Record<string, string> = {
    hotAirTemp: "熱風溫度",
    setTemp: "設定溫度",
    moistureValue: "水分",
    grainTemp: "穀溫",
  };
  const UNITS: Record<string, string> = {
    hotAirTemp: "°C",
    setTemp: "°C",
    moistureValue: "%",
    grainTemp: "°C",
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const tooltipFormatter = (value: any, name: any) => {
    if (value == null) return ["--", String(name)];
    return [`${value}${UNITS[name] ?? ""}`, LABELS[name] ?? String(name)];
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const labelFormatter = (label: any, payload: readonly any[]) => {
    if (payload?.length > 0 && payload[0]?.payload?.timestamp) {
      return formatDateTime(
        new Date(payload[0].payload.timestamp).toISOString()
      );
    }
    return String(label);
  };

  // 用真正的時間軸：長時間範圍的日期標籤會重複，當分類軸會把點疊在一起
  const axisTickFormatter = (timestamp: number): string =>
    formatAxisTime(new Date(timestamp).toISOString(), hours);

  const xTicks =
    data.length > 0
      ? axisTicks(data[0].timestamp, data[data.length - 1].timestamp, hours)
      : undefined;

  const viewButtons: { key: typeof view; label: string }[] = [
    { key: "all", label: "綜合" },
    { key: "temp", label: "溫度" },
    { key: "moisture", label: "水分" },
    { key: "grain", label: "穀溫" },
  ];

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-end sm:items-center justify-center">
      <div className="bg-white rounded-t-xl sm:rounded-xl w-full sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        <div className="sticky top-0 bg-white px-4 py-3 border-b flex items-center justify-between">
          <h2 className="text-base font-bold">
            第 {deviceId} 台
          </h2>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setTab("chart")}
              className={`px-3 py-1 text-xs rounded-full font-medium ${
                tab === "chart"
                  ? "bg-blue-500 text-white"
                  : "bg-gray-100 text-gray-600"
              }`}
            >
              趨勢圖
            </button>
            <button
              onClick={() => setTab("batches")}
              className={`px-3 py-1 text-xs rounded-full font-medium ${
                tab === "batches"
                  ? "bg-blue-500 text-white"
                  : "bg-gray-100 text-gray-600"
              }`}
            >
              歷史批次
            </button>
            <button
              onClick={onClose}
              className="text-gray-400 text-xl px-2"
            >
              ✕
            </button>
          </div>
        </div>

        {tab === "batches" && (
          <div className="px-4 py-3">
            {batches.length === 0 ? (
              <div className="text-center text-gray-400 py-8">
                暫無烘乾批次記錄
              </div>
            ) : (
              <div className="space-y-2">
                {batches.map((b) => (
                  <div
                    key={b.id}
                    data-testid={`batch-${b.id}`}
                    className={`rounded-lg border px-3 py-2 ${
                      b.is_active
                        ? "border-orange-300 bg-orange-50"
                        : "border-gray-200 bg-white"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded font-bold ${
                            b.is_active
                              ? "bg-orange-500 text-white"
                              : "bg-green-500 text-white"
                          }`}
                        >
                          {b.is_active ? "烘乾中" : "已完成"}
                        </span>
                        {b.grain_type_name && (
                          <span className="text-xs text-gray-500">
                            {b.grain_type_name}
                          </span>
                        )}
                      </div>
                      <span className="text-xs text-gray-400">
                        {formatDuration(b.duration_minutes)}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 mt-1 text-sm">
                      {b.initial_moisture == null &&
                      b.final_moisture == null &&
                      !b.is_active ? (
                        <span className="text-xs font-medium text-gray-400">
                          {NO_MOISTURE_DATA_TEXT}
                        </span>
                      ) : (
                        <>
                          <div className="flex items-baseline gap-1">
                            <span className="text-[10px] text-gray-400">起始</span>
                            <BatchMoisture
                              value={b.initial_moisture}
                              pending={false}
                              color="text-blue-600"
                            />
                          </div>
                          <span className="text-gray-300">→</span>
                          <div className="flex items-baseline gap-1">
                            <span className="text-[10px] text-gray-400">結束</span>
                            <BatchMoisture
                              value={b.final_moisture}
                              pending={b.is_active}
                              color="text-green-600"
                            />
                          </div>
                        </>
                      )}
                      {b.target_moisture != null && (
                        <div className="flex items-baseline gap-1">
                          <span className="text-[10px] text-gray-400">
                            目標
                          </span>
                          <span className="text-xs text-gray-500">
                            {b.target_moisture}%
                          </span>
                        </div>
                      )}
                    </div>
                    <div className="text-[10px] text-gray-400 mt-1">
                      {formatBatchDate(b.started_at)}
                      {b.ended_at && ` — ${formatBatchDate(b.ended_at)}`}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === "chart" && (
          <>
        <div
          role="group"
          aria-label="時間範圍"
          className="px-4 pt-3 flex flex-wrap items-center gap-1"
        >
          {TREND_RANGES.map((r) => (
            <button
              key={r.hours}
              onClick={() => setHours(r.hours)}
              aria-pressed={hours === r.hours}
              className={`px-3 py-1 text-xs rounded-full font-medium ${
                hours === r.hours
                  ? "bg-gray-800 text-white"
                  : "bg-gray-100 text-gray-600"
              }`}
            >
              {r.label}
            </button>
          ))}
          {refreshing && (
            <span className="text-xs text-gray-400 ml-1">載入中…</span>
          )}
          {loadError && !refreshing && (
            <span className="text-xs text-red-500 ml-1">讀取失敗，請再試一次</span>
          )}
        </div>

        <div className="px-4 py-2 flex gap-1">
          {viewButtons.map((v) => (
            <button
              key={v.key}
              onClick={() => setView(v.key)}
              className={`px-3 py-1 text-xs rounded-full font-medium ${
                view === v.key
                  ? "bg-blue-500 text-white"
                  : "bg-gray-100 text-gray-600"
              }`}
            >
              {v.label}
            </button>
          ))}
        </div>

        <div className="px-2 pb-4">
          {(view === "all" || view === "temp") && (
            <div className="mb-4">
              {view === "all" && (
                <h3 className="text-xs font-bold text-gray-500 px-2 mb-1">
                  溫度曲線
                </h3>
              )}
              <ResponsiveContainer width="100%" height={200}>
                <LineChart data={data}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis
                    dataKey="timestamp"
                    type="number"
                    scale="time"
                    domain={["dataMin", "dataMax"]}
                    tickFormatter={axisTickFormatter}
                    ticks={xTicks}
                    tick={{ fontSize: 10 }}
                    interval="preserveStartEnd"
                  />
                  <YAxis
                    tick={{ fontSize: 10 }}
                    domain={["auto", "auto"]}
                    unit="°C"
                  />
                  <Tooltip
                    formatter={tooltipFormatter}
                    labelFormatter={labelFormatter}
                  />
                  <Legend
                    formatter={(v) =>
                      v === "hotAirTemp" ? "熱風溫度" : "設定溫度"
                    }
                  />
                  <Line
                    type="monotone"
                    dataKey="hotAirTemp"
                    stroke="#ef4444"
                    strokeWidth={2}
                    dot={false}
                    connectNulls
                  />
                  <Line
                    type="monotone"
                    dataKey="setTemp"
                    stroke="#f97316"
                    strokeWidth={1}
                    strokeDasharray="4 4"
                    dot={false}
                    connectNulls
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}

          {(view === "all" || view === "moisture") && (
            <div className="mb-4">
              {view === "all" && (
                <h3 className="text-xs font-bold text-gray-500 px-2 mb-1">
                  水分曲線
                </h3>
              )}
              <ResponsiveContainer width="100%" height={200}>
                <LineChart data={data}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis
                    dataKey="timestamp"
                    type="number"
                    scale="time"
                    domain={["dataMin", "dataMax"]}
                    tickFormatter={axisTickFormatter}
                    ticks={xTicks}
                    tick={{ fontSize: 10 }}
                    interval="preserveStartEnd"
                  />
                  <YAxis
                    tick={{ fontSize: 10 }}
                    domain={["auto", "auto"]}
                    unit="%"
                  />
                  <Tooltip
                    formatter={tooltipFormatter}
                    labelFormatter={labelFormatter}
                  />
                  <Legend
                    formatter={() => "水分值"}
                  />
                  <Line
                    type="monotone"
                    dataKey="moistureValue"
                    stroke="#2563eb"
                    strokeWidth={2}
                    dot={false}
                    connectNulls
                  />
                  {moistureSetting !== null && (
                    <ReferenceLine
                      y={moistureSetting}
                      stroke="#22c55e"
                      strokeDasharray="6 3"
                      label={{
                        value: `設定 ${moistureSetting}%`,
                        position: "right",
                        fontSize: 10,
                        fill: "#22c55e",
                      }}
                    />
                  )}
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}

          {(view === "all" || view === "grain") && (
            <div className="mb-4">
              {view === "all" && (
                <h3 className="text-xs font-bold text-gray-500 px-2 mb-1">
                  穀溫曲線
                </h3>
              )}
              <ResponsiveContainer width="100%" height={200}>
                <LineChart data={data}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis
                    dataKey="timestamp"
                    type="number"
                    scale="time"
                    domain={["dataMin", "dataMax"]}
                    tickFormatter={axisTickFormatter}
                    ticks={xTicks}
                    tick={{ fontSize: 10 }}
                    interval="preserveStartEnd"
                  />
                  <YAxis
                    tick={{ fontSize: 10 }}
                    domain={["auto", "auto"]}
                    unit="°C"
                  />
                  <Tooltip
                    formatter={tooltipFormatter}
                    labelFormatter={labelFormatter}
                  />
                  <Legend
                    formatter={() => "穀溫"}
                  />
                  <Line
                    type="monotone"
                    dataKey="grainTemp"
                    stroke="#d97706"
                    strokeWidth={2}
                    dot={false}
                    connectNulls
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}

          {moistureStale ? (
            <NoMoistureDataPanel updatedAt={moistureUpdatedAt} />
          ) : (
            estimate && <EstimatePanel estimate={estimate} />
          )}

          {data.length === 0 && (
            <div className="text-center text-gray-400 py-8">
              暫無歷史資料
            </div>
          )}
        </div>
          </>
        )}
      </div>
    </div>
  );
}

function formatCompletionTime(ts: number): string {
  return new Date(ts).toLocaleTimeString("zh-TW", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function confidenceLabel(rSquared: number, count: number): string {
  if (count >= 8 && rSquared >= 0.8) return "高";
  if (count >= 5 && rSquared >= 0.5) return "中";
  return "低";
}

function confidenceDots(rSquared: number, count: number): string {
  const level =
    count >= 8 && rSquared >= 0.8 ? 3
      : count >= 5 && rSquared >= 0.5 ? 2
        : 1;
  return "●".repeat(level) + "○".repeat(3 - level);
}

interface BatchMoistureProps {
  value: number | null;
  pending: boolean;
  color: string;
}

function BatchMoisture({ value, pending, color }: BatchMoistureProps) {
  const text = batchMoistureText(value, pending);
  const noData = text === NO_MOISTURE_DATA_TEXT;
  return (
    <span className={noData ? "text-xs font-medium text-gray-400" : `font-bold ${color}`}>
      {text}
    </span>
  );
}

function NoMoistureDataPanel({ updatedAt }: { updatedAt: string | null }) {
  return (
    <div
      data-testid="estimate-panel"
      className="mx-2 mb-4 rounded-lg bg-gray-50 border border-gray-200 px-4 py-3"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-bold text-gray-600">📊 烘乾推估</h3>
        <span className="text-sm font-bold text-gray-500">{NO_MOISTURE_DATA_TEXT}</span>
      </div>
      <p className="text-[11px] text-gray-400 mt-1">
        水分計超過 30 分鐘沒有更新，無法推估完成時間。
        {updatedAt && `最後更新 ${formatDateTime(updatedAt)}。`}
      </p>
    </div>
  );
}

function EstimatePanel({ estimate }: { estimate: DryingEstimate }) {
  const conf = confidenceLabel(estimate.rSquared, estimate.dataPointCount);
  const dots = confidenceDots(estimate.rSquared, estimate.dataPointCount);

  return (
    <div
      data-testid="estimate-panel"
      className="mx-2 mb-4 rounded-lg bg-indigo-50 border border-indigo-200 px-4 py-3"
    >
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-xs font-bold text-indigo-800">
          📊 烘乾推估
        </h3>
        <span className="text-[10px] text-indigo-400">
          {dots} 信心{conf} | 取樣 {estimate.dataPointCount} 點
        </span>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1">
            <span className="text-[10px] text-indigo-600 bg-indigo-100 rounded px-1 font-bold">
              估
            </span>
            <span className="text-xs text-gray-500">已烘乾</span>
          </div>
          <span className="text-sm font-bold text-gray-700">
            {formatDuration(estimate.estimatedElapsedMinutes)}
          </span>
        </div>

        <div className="flex items-center justify-between">
          <span className="text-xs text-gray-500">水分變化</span>
          <span className="text-xs text-gray-700">
            {estimate.peakMoisture}% → {estimate.currentMoisture}%
          </span>
        </div>

        <div className="flex items-center justify-between">
          <span className="text-xs text-gray-500">下降速率</span>
          <span className="text-xs text-gray-700">
            {Math.abs(estimate.ratePerHour).toFixed(2)} %/小時
          </span>
        </div>

        {estimate.etaMinutes !== null && estimate.completionTimestamp !== null && (
          <div className="flex items-center justify-between pt-1 border-t border-indigo-100">
            <div className="flex items-center gap-1">
              <span className="text-[10px] text-indigo-600 bg-indigo-100 rounded px-1 font-bold">
                估
              </span>
              <span className="text-xs text-gray-500">預計完成</span>
            </div>
            <div className="text-right">
              <span className="text-sm font-bold text-indigo-700">
                {formatCompletionTime(estimate.completionTimestamp)}
              </span>
              <span className="text-[10px] text-gray-400 ml-1">
                (約{formatDuration(estimate.etaMinutes)}後)
              </span>
            </div>
          </div>
        )}

        {estimate.etaMinutes === null && estimate.currentMoisture <= estimate.peakMoisture * 0.6 && (
          <div className="flex items-center justify-between pt-1 border-t border-indigo-100">
            <span className="text-xs text-green-600 font-bold">
              ✅ 水分已達標或接近目標
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
