// 水分計基板（Modbus slave 02）整塊沒回應時的通知規則。
// 這裡不可 import 任何 next/* —— poller/main.ts 在純 Node 環境執行。
import type { createServiceClient } from "@/lib/supabase";
import { sendLineFlexNotify, getSiteUrl } from "@/lib/line-notify";
import { TABLE } from "@/lib/db-tables";
import { MOISTURE_STALE_MS, NO_MOISTURE_DATA_TEXT } from "./final-moisture";

export const ALERT_TYPE_MOISTURE_NO_DATA = "moisture_no_data";
export const ALERT_TYPE_MOISTURE_RECOVERED = "moisture_recovered";
/** rhm_alerts.device_id：0 代表整塊水分計基板，不是某一台水分計 */
const BOARD_DEVICE_ID = 0;
const BOARD_DEVICE_TYPE = "moisture_meter";

export type MoistureBoardAction = "notify-outage" | "notify-recovery" | "none";

export interface MoistureBoardObservation {
  /** 這一輪連得上工廠，而且乾燥機基板有回應。false 時問題在網路，不在水分計基板 */
  linkOk: boolean;
  /** 這一輪至少有一台水分計讀取成功 */
  respondedThisPoll: boolean;
  /** 水分計基板上次成功回應的時間；從來沒有回應過是 null */
  lastResponseMs: number | null;
  lastOutageNotifiedMs: number | null;
  lastRecoveryNotifiedMs: number | null;
  nowMs: number;
  maxSilenceMs?: number;
}

/**
 * 同一次中斷只通知一次：最近一則「中斷」通知之後還沒有「恢復」通知，就視為中斷仍在進行。
 * 不看告警的 is_resolved，因為使用者可以在畫面的鈴鐺把告警清掉。
 */
export function decideMoistureBoardAction(o: MoistureBoardObservation): MoistureBoardAction {
  if (!o.linkOk) return "none";

  const outageOpen =
    o.lastOutageNotifiedMs !== null &&
    (o.lastRecoveryNotifiedMs === null || o.lastRecoveryNotifiedMs < o.lastOutageNotifiedMs);

  if (o.respondedThisPoll) return outageOpen ? "notify-recovery" : "none";
  if (outageOpen) return "none";

  const maxSilenceMs = o.maxSilenceMs ?? MOISTURE_STALE_MS;
  const silentTooLong = o.lastResponseMs === null || o.nowMs - o.lastResponseMs > maxSilenceMs;
  return silentTooLong ? "notify-outage" : "none";
}

function formatTaipei(ms: number): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Taipei",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(ms));
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("month")}/${get("day")} ${get("hour")}:${get("minute")}`;
}

export function outageMessage(lastResponseMs: number | null): string {
  const minutes = Math.round(MOISTURE_STALE_MS / 60_000);
  const last = lastResponseMs === null ? "沒有紀錄" : formatTaipei(lastResponseMs);
  return `${NO_MOISTURE_DATA_TEXT}：水分計基板超過 ${minutes} 分鐘沒有回應（最後回應 ${last}）`;
}

export function recoveryMessage(): string {
  return "水分計已恢復：水分計基板恢復回應，水分資料恢復更新";
}

type Supabase = ReturnType<typeof createServiceClient>;

async function latestAlertMs(supabase: Supabase, alertType: string): Promise<number | null> {
  const { data, error } = await supabase
    .from(TABLE.ALERTS)
    .select("created_at")
    .eq("device_type", BOARD_DEVICE_TYPE)
    .eq("device_id", BOARD_DEVICE_ID)
    .eq("alert_type", alertType)
    .order("created_at", { ascending: false })
    .limit(1);
  if (error) throw new Error(`讀取 ${alertType} 告警失敗: ${error.message}`);
  const createdAt = data?.[0]?.created_at as string | undefined;
  return createdAt ? Date.parse(createdAt) : null;
}

async function latestBoardResponseMs(supabase: Supabase): Promise<number | null> {
  const { data, error } = await supabase
    .from(TABLE.MOISTURE_STATUS)
    .select("updated_at")
    .order("updated_at", { ascending: false })
    .limit(1);
  if (error) throw new Error(`讀取水分計狀態失敗: ${error.message}`);
  const updatedAt = data?.[0]?.updated_at as string | undefined;
  return updatedAt ? Date.parse(updatedAt) : null;
}

export interface PollOutcome {
  linkOk: boolean;
  respondedThisPoll: boolean;
}

/** 每輪輪詢結束後呼叫一次。回傳這一輪做了什麼，給日誌用。 */
export async function watchMoistureBoard(
  supabase: Supabase,
  outcome: PollOutcome
): Promise<MoistureBoardAction> {
  if (!outcome.linkOk) return "none";

  const [lastResponseMs, lastOutageNotifiedMs, lastRecoveryNotifiedMs] = await Promise.all([
    latestBoardResponseMs(supabase),
    latestAlertMs(supabase, ALERT_TYPE_MOISTURE_NO_DATA),
    latestAlertMs(supabase, ALERT_TYPE_MOISTURE_RECOVERED),
  ]);

  const nowMs = Date.now();
  const action = decideMoistureBoardAction({
    ...outcome,
    lastResponseMs,
    lastOutageNotifiedMs,
    lastRecoveryNotifiedMs,
    nowMs,
  });
  if (action === "none") return action;

  const nowIso = new Date(nowMs).toISOString();
  const nowText = new Date(nowMs).toLocaleString("zh-TW", { timeZone: "Asia/Taipei" });

  if (action === "notify-outage") {
    const message = outageMessage(lastResponseMs);
    // 先寫告警再推播：寫入失敗就不推播，避免下一輪重複發
    const { error } = await supabase.from(TABLE.ALERTS).insert({
      device_type: BOARD_DEVICE_TYPE,
      device_id: BOARD_DEVICE_ID,
      alert_type: ALERT_TYPE_MOISTURE_NO_DATA,
      error_code: 0,
      message,
      notified_at: nowIso,
    });
    if (error) throw new Error(`寫入水分計無資料告警失敗: ${error.message}`);

    await sendLineFlexNotify({
      title: NO_MOISTURE_DATA_TEXT,
      icon: "⚠️",
      headerColor: "#D97706",
      sections: [
        { label: "狀況", value: `水分計基板超過 ${Math.round(MOISTURE_STALE_MS / 60_000)} 分鐘沒有回應` },
        { label: "最後回應", value: lastResponseMs === null ? "沒有紀錄" : formatTaipei(lastResponseMs) },
        { label: "影響", value: "畫面與通知不顯示水分，烘乾推估停用" },
        { label: "時間", value: nowText },
      ],
      buttonLabel: "查看監控面板",
      buttonUri: getSiteUrl(),
      altText: `⚠️ ${message}`,
    });
    return action;
  }

  const message = recoveryMessage();
  // 恢復紀錄只用來標記「這次中斷已結束」，直接寫成已解除，不留在鈴鐺裡
  const { error } = await supabase.from(TABLE.ALERTS).insert({
    device_type: BOARD_DEVICE_TYPE,
    device_id: BOARD_DEVICE_ID,
    alert_type: ALERT_TYPE_MOISTURE_RECOVERED,
    error_code: 0,
    message,
    notified_at: nowIso,
    is_resolved: true,
    resolved_at: nowIso,
  });
  if (error) throw new Error(`寫入水分計恢復紀錄失敗: ${error.message}`);

  await supabase
    .from(TABLE.ALERTS)
    .update({ is_resolved: true, resolved_at: nowIso })
    .eq("device_type", BOARD_DEVICE_TYPE)
    .eq("device_id", BOARD_DEVICE_ID)
    .eq("alert_type", ALERT_TYPE_MOISTURE_NO_DATA)
    .eq("is_resolved", false);

  await sendLineFlexNotify({
    title: "水分計已恢復",
    icon: "✅",
    headerColor: "#16A34A",
    sections: [
      { label: "狀況", value: "水分計基板恢復回應" },
      {
        label: "中斷開始",
        value: lastOutageNotifiedMs === null ? "沒有紀錄" : formatTaipei(lastOutageNotifiedMs),
      },
      { label: "時間", value: nowText },
    ],
    buttonLabel: "查看監控面板",
    buttonUri: getSiteUrl(),
    altText: `✅ ${message}`,
  });
  return action;
}
