import { test, expect } from "@playwright/test";

const PHONE = { width: 390, height: 844 };

test.describe("Trend chart time range", () => {
  test.use({ viewport: PHONE });

  test("loads the selected range and marks its button as active", async ({ page }) => {
    const requestedHours: string[] = [];
    await page.route("**/api/readings/**", async (route) => {
      const hours = new URL(route.request().url()).searchParams.get("hours") ?? "";
      requestedHours.push(hours);
      await route.fulfill({
        json: { deviceId: 1, hours: Number(hours), dryer: [], moisture: [], moistureSetting: null },
      });
    });
    await page.route("**/api/batches/**", (route) =>
      route.fulfill({ json: { deviceId: 1, batches: [] } })
    );

    await page.goto("/", { timeout: 60_000 });
    await page.locator("button", { hasText: "趨勢" }).first().click();

    const range = page.getByRole("group", { name: "時間範圍" });
    await expect(range.getByRole("button")).toHaveText(["24 小時", "3 天", "7 天", "30 天"]);
    await expect(range.getByRole("button", { name: "24 小時" })).toHaveAttribute("aria-pressed", "true");

    await range.getByRole("button", { name: "7 天" }).click();

    await expect(range.getByRole("button", { name: "7 天" })).toHaveAttribute("aria-pressed", "true");
    await expect(range.getByRole("button", { name: "24 小時" })).toHaveAttribute("aria-pressed", "false");
    // 開發模式的 React StrictMode 會把 effect 跑兩次，所以只看第一次和最後一次
    await expect.poll(() => requestedHours.at(-1)).toBe("168");
    expect(requestedHours[0]).toBe("24");
    expect(new Set(requestedHours)).toEqual(new Set(["24", "168"]));

    const box = await range.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(PHONE.width);
  });
});
