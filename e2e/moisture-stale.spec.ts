import { test, expect, type Page } from "@playwright/test";

const NO_DATA = "水分計無資料";
const STALE_VALUE = 20.1;
const FRESH_VALUE = 16.4;

function moistureRow(meterId: number, value: number, updatedAt: string) {
  return {
    meter_id: meterId,
    moisture_setting: 15,
    last_moisture_value: value,
    grain_temp: 31,
    mode: "AUTO",
    error_code: 0,
    error_name: null,
    updated_at: updatedAt,
  };
}

function dryerRow(dryerId: number) {
  return {
    dryer_id: dryerId,
    is_online: true,
    status_code: 1,
    status_name: "停止",
    error_code: 0,
    error_name: null,
    hot_air_temp: 30,
    set_temp: 45,
    updated_at: new Date().toISOString(),
  };
}

async function mockStatus(page: Page) {
  const now = Date.now();
  const stale = new Date(now - 14 * 24 * 60 * 60_000).toISOString();
  const fresh = new Date(now - 5 * 60_000).toISOString();

  await page.route("**/rest/v1/rhm_dryer_status*", (route) =>
    route.fulfill({ json: [dryerRow(1), dryerRow(2)] })
  );
  await page.route("**/rest/v1/rhm_moisture_status*", (route) =>
    route.fulfill({
      json: [moistureRow(1, STALE_VALUE, stale), moistureRow(2, FRESH_VALUE, fresh)],
    })
  );
  await page.route("**/rest/v1/rhm_alerts*", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/estimates", (route) => route.fulfill({ json: { estimates: {} } }));
}

for (const view of [
  { name: "手機版", path: "/", viewport: { width: 390, height: 844 } },
  { name: "iPad 版", path: "/ipad", viewport: { width: 1024, height: 768 } },
]) {
  test.describe(`${view.name}：水分計超過 30 分鐘沒更新`, () => {
    test.use({ viewport: view.viewport });

    test("過期的水分計顯示「水分計無資料」，不顯示舊數字", async ({ page }) => {
      await mockStatus(page);
      await page.goto(view.path, { timeout: 60_000 });

      const staleRow = page.getByTestId("device-1");
      await expect(staleRow.getByText(NO_DATA)).toBeVisible();
      await expect(staleRow).not.toContainText(`${STALE_VALUE}`);
      await expect(staleRow).not.toContainText("31°C");
    });

    test("最近有更新的水分計照常顯示水分值", async ({ page }) => {
      await mockStatus(page);
      await page.goto(view.path, { timeout: 60_000 });

      const freshRow = page.getByTestId("device-2");
      await expect(freshRow).toContainText(`${FRESH_VALUE}`);
      await expect(freshRow.getByText(NO_DATA)).toHaveCount(0);
    });
  });
}
