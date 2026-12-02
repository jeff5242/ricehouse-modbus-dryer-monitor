# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

稻穀烘乾機遠端監控系統 (Rice Dryer Remote Monitoring System) for 大橋米/壽米屋.
Monitors ~10 三久 (Sanjiu) grain dryers + CS-R moisture meters via Modbus RTU over Moxa NPort 5150 serial-to-Ethernet converters.

## Architecture

```
三久乾燥機/水分計 → RS-485 Modbus RTU → Moxa NPort 5150 (TCP Server)
    ↑ Vercel Cron (1min) polls via TCP → parses Modbus RTU frames
    → writes to Supabase (PostgreSQL + Realtime)
    → Next.js PWA dashboard (mobile-first)
    → LINE Messaging API alerts on errors/completion
```

No on-site collector. Vercel API Route connects directly to NPort's public IP via TCP socket, sends raw Modbus RTU frames (with CRC), parses responses.

## Tech Stack

- **Frontend**: Next.js 16 (App Router) + Tailwind CSS + PWA
- **Backend**: Vercel serverless API Routes
- **Database**: Supabase (PostgreSQL + Realtime subscriptions)
- **Protocol**: Modbus RTU over TCP (not Modbus TCP — raw RTU frames through NPort transparent mode)
- **Notifications**: LINE Messaging API (Official Account push/broadcast)

## Commands

```bash
npm run dev          # Start dev server (http://localhost:3000)
npm run build        # Production build
npm run lint         # ESLint
npm test             # 單元測試（node:test + tsx）：poller/、src/lib/ 底下的 *.test.ts
npx tsc --noEmit     # 型別檢查
E2E_PORT=3111 npx playwright test   # E2E；3000 埠被別的專案佔用時用 E2E_PORT 換埠（預設 3000）
```

### 部署到 Vercel

push 到 GitHub **不會**自動部署。必須手動執行：

```bash
vercel --prod --yes
```

- 從乾淨的目錄執行（例如 `git worktree add <dir> HEAD`，再把 `.vercel/` 複製過去），不要帶 `node_modules`、`.next`、`test-results`、`*.sync-conflict-*`。
- 部署後用手機寬度（390 px）開正式站確認畫面。
- 輪詢器不在 Vercel 上。改到 `poller/` 或 `src/lib/poll/` 時，另外要重新部署 berth（見「常駐 Poller」）。

## Key Files

- `src/lib/modbus/client.ts` — Raw TCP socket → Modbus RTU frame builder + CRC16 + response parser
- `src/lib/modbus/parser.ts` — Converts raw register values to structured DryerData / MoistureData
- `src/lib/modbus/constants.ts` — Dryer model codes, status codes, error codes, grain types (all from 三久 spec)
- `src/app/api/cron/poll-modbus/route.ts` — Vercel Cron endpoint: polls all devices, upserts status, inserts readings, triggers LINE alerts
- `src/components/dashboard.tsx` — Main PWA dashboard with Supabase Realtime subscriptions
- `supabase/migrations/001_initial_schema.sql` — Full database schema
- `docs/大橋米MODBUS(R2).docx` — Original Modbus register specification from 三久

## Modbus Protocol Details

Two independent communication boards on the same RS-485 bus (daisy-chained), each with its own Modbus slave ID:

| Board | Purpose | Slave ID | Address Pattern | Addr Shift |
|-------|---------|----------|-----------------|------------|
| Board 1 | Dryer status | **0x01** | `00x0H`-`00x4H` (x=device 0-F) | x << 4 |
| Board 2 | CS-R moisture meter | **0x02** | `0x00H`-`0x0FH` (x=device 0-F) | x << 8 |

- NPort 5150A: 1 serial port → both boards share TCP port 4001
- Serial: **9600, 8-N-2** (confirmed by field testing 2026-06-17)
- Only Function 03H (read) and 06H (write) supported
- Max 12 words per read request
- CRC byte order: little-endian (standard Modbus RTU)
- Exception codes: 02H (illegal address), 03H (illegal value), 09H (CRC error)
- RS-485 signal quality ~50-60% CRC pass rate → retry mechanism required

## 現場實測事實（2026-12 調查）

- **NPort 可以同時接受多條 TCP 連線**，並把序列埠的回應廣播給每一條連線。舊文件寫「Max Connection 1」與實測不符。後果：兩個程式同時輪詢時，會收到對方請求的回應，要靠 slave ID、位址與 CRC 分辨。NPort 管理頁面上的 Max connection 設定值未確認。
- **工廠網路約每 14 分鐘中斷幾分鐘**，從 2026-06 就是這樣，原因未確認（待現場查路由器記錄、NPort IP 衝突）。輪詢器的 `TCP 連線失敗` 多半是這個原因，不是連線沒釋放。因應：連線失敗後 60 秒重試（`POLL_CONNECT_RETRY_MS`）。
- **水分計基板（slave 02）從 2026-11-18 11:33（台北時間）起沒有回應**。`rhm_moisture_status` 留著的是舊值。
  - 超過 30 分鐘沒更新就視為沒有資料（`MOISTURE_STALE_MS`，`src/lib/poll/final-moisture.ts`）。
  - LINE「烘乾完成」通知、批次的起始／結束水分、手機版與 iPad 版儀表板都套用這個規則，顯示「水分計無資料」，不顯示舊數字。
- 乾燥機 9、10 號回報未連線（reg0 bit7 = 0）。現場有沒有這兩台，未確認。

## 烘乾批次（`rhm_drying_batches`）

- 表已於 2026-12-02 用 `supabase/migrations/003_drying_batches.sql` 建立（RLS 開啟、一條讀取政策）。
- 同一天從 2026-06-17 以來的 `rhm_dryer_readings`／`rhm_moisture_readings` 回推，寫入 185 個歷史批次（1、2、4–8 號機）。
  - 規則：`src/lib/batches/infer-batches.ts`（狀態 0x06/0x07 算烘乾中；讀數中斷超過 3 小時就切成兩批；水分取開始／結束前後 30 分鐘內的讀數）。
  - 腳本：`npx tsx --env-file=.env.local scripts/backfill-batches.mts`（預設只試算；`--apply` 才寫入；`--list` 列出明細）。同一台機器 ±30 分鐘內已有批次就跳過，可以重複執行。
- 新的批次由輪詢器（`src/lib/poll/run-poll.ts`）在烘乾開始／完成時寫入。
- Supabase REST 一次最多回 1000 列，讀歷史資料必須分頁。

## Environment Variables

See `.env.example`. Critical ones:
- `NPORT_HOST` — Factory's static public IP
- `NPORT_DRYER_PORT` / `NPORT_MOISTURE_PORT` — NPort TCP Server ports (both 4001 for NPort 5150A single-port)
- `MODBUS_DRYER_SLAVE_ID` / `MODBUS_MOISTURE_SLAVE_ID` — Modbus slave addresses (0x01 dryer / 0x02 moisture, set on board DIP switches)
- `CRON_SECRET` — Vercel Cron authentication token
- `LINE_CHANNEL_ACCESS_TOKEN` — LINE Official Account Channel Access Token
- `LINE_CHANNEL_SECRET` — LINE Channel Secret
- `LINE_PUSH_TARGET_ID` — (optional) push target user/group ID; omit to broadcast

## 常駐 Poller（2026-09-28 起，取代 pg_cron 打 Vercel）

輪詢核心已抽到 `src/lib/poll/run-poll.ts`（純 Node，無 next 依賴）。
`src/app/api/cron/poll-modbus/route.ts` 只剩驗證 + 呼叫，保留給手動觸發（`trigger-poll`）與備援。

- 入口：`poller/main.ts`（`npx tsx poller/main.ts`）。完成後才排下一輪，永不重疊；SIGTERM 等當前輪跑完再退出。
- 環境變數：同 `.env.example`，另加 `SITE_URL`（LINE 通知按鈕連結）、`POLL_INTERVAL_MS`（預設 300000）與 `POLL_CONNECT_RETRY_MS`（連不上 NPort 時的重試間隔，預設 60000）。
- 映像：`Dockerfile.poller`（node:24-alpine，~100 MB 記憶體）。
- **正式執行位置：berth EC2（52.197.254.244）**，容器名 `rhm-poller`，`--restart unless-stopped`，記憶體上限 256 MB，日誌輪替 10 MB×3。
  - 原始碼：`/home/www/poller/ricehouse-modbus-dryer-monitor/`（rsync，不含 node_modules/.git）
  - env：`/home/www/poller/rhm-poller.env`（600，不進 git）
  - 看日誌：`sudo docker logs -f rhm-poller`（每行一個 JSON，`msg:"輪詢完成"` 帶 dryers/moistureMeters/errors）
  - 更新：本機 rsync 上去 → `sudo docker build -f Dockerfile.poller -t rhm-poller .` → `sudo docker rm -f rhm-poller` → 同樣的 `docker run`（指令見 git log 2026-09-28）
- 切換順序：**先確認 berth 至少成功寫入一輪**（Supabase `rhm_dryer_status.updated_at` 更新且 `is_online=true`），再到 Supabase `ldjugtfxtxnpvkqvjxew` 執行 `select cron.alter_job(1, active := false);` 停掉 pg_cron。Vercel 的每日 cron（`vercel.json`）可留作備援。
- 為什麼搬：Vercel Hobby Fluid Active CPU 一個月 4 小時，這支輪詢器一台就吃掉 51%（pg_cron 每 5 分鐘打，每次 27–55 秒，10.6% timeout）。serverless 對現場設備開長連線是拿錯工具。
