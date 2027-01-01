import { expect, test } from "@playwright/test";
import { ensureSampleCompany } from "./sample-company";

/*
 * B375: the demo's Close page, "Open exceptions by type", on a phone. The Owner column sat past the right edge of its
 * box at 390 px, so who owns each type took a sideways swipe to find. The decorative share bar now gives it the room.
 */
test.beforeAll(ensureSampleCompany);

test("Close: every column of Open exceptions by type is in view without a swipe", async ({ page }) => {
  await page.goto("/control/sign-in");
  await page.getByTestId("demo-card").getByRole("link", { name: "Open demo" }).click();
  await expect(page).toHaveURL(/\/control\/merchant(\/overview)?$/);
  await page.waitForLoadState("load");
  await page.goto("/control/merchant/month-end");
  await page.waitForLoadState("load");
  const box = page.getByRole("region", { name: "Open exceptions by type" });
  await expect(box).toBeVisible();
  expect(await box.evaluate((el) => el.scrollWidth - el.clientWidth), "Open exceptions by type needs no sideways scroll").toBeLessThanOrEqual(0);
  // the box sits below the fold on a phone, so compare edges rather than the page's viewport: Owner ends inside the box
  const owner = box.getByRole("columnheader", { name: "Owner" });
  await expect(owner).toBeVisible();
  const [o, r] = await Promise.all([owner.boundingBox(), box.boundingBox()]);
  expect(o && r && o.x + o.width <= r.x + r.width + 0.5, "Owner ends inside the box, no swipe needed").toBe(true);
  // and the share bar is still there on a desktop
  if ((page.viewportSize()?.width ?? 0) > 600) await expect(box.getByRole("columnheader", { name: "Share of value" })).toBeVisible();
});
