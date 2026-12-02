import { test, expect, type Page } from "@playwright/test";

const NO_DATA = "水分計無資料";
const PHONE = { width: 390, height: 844 };

/** 每 10 分鐘下降 0.5% 的水分讀數，最後一筆在 endMinutesAgo 分鐘前 */
function moistureReadings(endMinutesAgo: number) {
  const now = Date.now();
  return Array.from({ length: 8 }, (_, i) => ({
    moisture_value: 22 - i * 0.5,
    grain_temp: 30,
    recorded_at: new Date(now - (endMinutesAgo + (7 - i) * 10) * 60_000).toISOString(),
  }));
}

async function openTrend(page: Page, meterSilentMinutes: number, batches: unknown[] = []) {
  const now = Date.now();
  await page.route("**/api/readings/**", (route) =>
    route.fulfill({
      json: {
        deviceId: 1,
        hours: 24,
        dryer: [],
        moisture: moistureReadings(meterSilentMinutes),
        moistureSetting: 15,
        moistureUpdatedAt: new Date(now - meterSilentMinutes * 60_000).toISOString(),
      },
    })
  );
  await page.route("**/api/batches/**", (route) =>
    route.fulfill({ json: { deviceId: 1, batches } })
  );
  await page.goto("/", { timeout: 60_000 });
  await page.locator("button", { hasText: "趨勢" }).first().click();
  await expect(page.getByRole("group", { name: "時間範圍" })).toBeVisible();
}

function batch(id: number, overrides: Record<string, unknown>) {
  return {
    id,
    started_at: "2026-11-30T01:00:00Z",
    ended_at: "2026-11-30T09:00:00Z",
    initial_moisture: 24.5,
    final_moisture: 15,
    target_moisture: 15,
    grain_type_name: null,
    duration_minutes: 480,
    is_active: false,
    ...overrides,
  };
}

test.describe("趨勢圖：水分計超過 30 分鐘沒更新", () => {
  test.use({ viewport: PHONE });

  test("烘乾推估不用舊水分計算，改顯示「水分計無資料」", async ({ page }) => {
    await openTrend(page, 45);

    const panel = page.getByTestId("estimate-panel");
    await expect(panel).toContainText(NO_DATA);
    await expect(panel).not.toContainText("預計完成");
    await expect(panel).not.toContainText("下降速率");
  });

  test("水分計最近有更新時照常顯示烘乾推估", async ({ page }) => {
    await openTrend(page, 2);

    const panel = page.getByTestId("estimate-panel");
    await expect(panel).toContainText("下降速率");
    await expect(panel).toContainText("預計完成");
    await expect(panel).not.toContainText(NO_DATA);
  });
});

test.describe("歷史批次：水分計沒有資料的批次", () => {
  test.use({ viewport: PHONE });

  test("已完成的批次缺水分時顯示「水分計無資料」，有值的照常顯示", async ({ page }) => {
    await openTrend(page, 45, [
      batch(1, { initial_moisture: null, final_moisture: null }),
      batch(2, {}),
    ]);
    await page.getByRole("button", { name: "歷史批次" }).click();

    const missing = page.getByTestId("batch-1");
    await expect(missing).toContainText(NO_DATA);
    await expect(missing).not.toContainText("--");

    const complete = page.getByTestId("batch-2");
    await expect(complete).toContainText("24.5%");
    await expect(complete).not.toContainText(NO_DATA);

    const box = await missing.boundingBox();
    expect(box!.x + box!.width).toBeLessThanOrEqual(PHONE.width);
  });

  test("烘乾中的批次：結束水分還沒產生，顯示 --", async ({ page }) => {
    await openTrend(page, 2, [
      batch(3, { is_active: true, ended_at: null, final_moisture: null, duration_minutes: null }),
    ]);
    await page.getByRole("button", { name: "歷史批次" }).click();

    const active = page.getByTestId("batch-3");
    await expect(active).toContainText("24.5%");
    await expect(active).toContainText("結束--");
    await expect(active).not.toContainText(NO_DATA);
  });
});
