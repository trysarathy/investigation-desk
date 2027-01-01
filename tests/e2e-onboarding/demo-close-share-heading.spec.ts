import { expect, test } from "@playwright/test";
import { ensureSampleCompany } from "./sample-company";

/*
 * B383: the demo's Close page, "Open exceptions by type", on a desktop. The "Share of value" column heading wrapped to
 * two lines, taller than every other heading in the row. It stays on one line wherever the bar column is shown, and the
 * box never scrolls sideways (it did at 1101–1199 px, 35 px at 1101, before the two cards stacked below 1280 px).
 */
test.beforeAll(ensureSampleCompany);

for (const theme of ["dark", "light"] as const) {
  test(`Close (${theme}): the "Share of value" heading is on one line, as tall as its neighbours`, async ({ page }) => {
    test.skip((page.viewportSize()?.width ?? 0) <= 600, "the bar column is hidden on a phone (B375)");
    await page.goto("/control/sign-in");
    await page.getByTestId("demo-card").getByRole("link", { name: "Open demo" }).click();
    await expect(page).toHaveURL(/\/control\/merchant(\/overview)?$/);
    await page.goto("/control/merchant/month-end");
    await page.waitForLoadState("load");
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    const box = page.getByRole("region", { name: "Open exceptions by type" });
    await expect(box).toBeVisible();
    for (const width of [1440, 1280, 1279, 1200, 1101, 1024, 700]) {
      await page.setViewportSize({ width, height: 900 });
      const label = box.getByRole("columnheader", { name: "Share of value" }).locator("span");
      const lines = await label.evaluate((el) => el.getClientRects().length);
      expect(lines, `"Share of value" on one line at ${width} px`).toBe(1);
      const [share, type] = await Promise.all([
        box.getByRole("columnheader", { name: "Share of value" }).boundingBox(),
        box.getByRole("columnheader", { name: "Type" }).boundingBox(),
      ]);
      expect(share && type && Math.abs(share.height - type.height) < 1, `heading row even at ${width} px`).toBe(true);
      expect(await box.evaluate((el) => el.scrollWidth - el.clientWidth), `no sideways scroll at ${width} px`).toBeLessThanOrEqual(0);
    }
  });
}
