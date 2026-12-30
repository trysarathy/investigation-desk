import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow } from "../e2e-merchant/helpers";
import { ensureSampleCompany } from "./sample-company";
import { serverErrorsSince, serverErrorMark } from "./server-errors";

/*
 * B331 (every approved mockup, e.g. 06-wallets-dark "Label · Chain · Address"; clearline-design-source `th`: 11.5px,
 * weight 500, sentence case, no letter-spacing): list table headers read as written, not in capitals. Checked on the
 * demo's Wallets (Deposit addresses) in both themes, with axe and no page overflow; the Wallets
 * table still needs no sideways scroll at 1440 px. DEMO_SCREENSHOT_DIR=<dir> saves screenshots.
 */
const dir = process.env.DEMO_SCREENSHOT_DIR;
test.beforeAll(ensureSampleCompany);
let mark = 0;
test.beforeEach(async () => { mark = await serverErrorMark(); });
test.afterEach(async () => { expect(await serverErrorsSince(mark), "the server threw no error while the demo was read").toEqual([]); });

test("demo tables: headers in sentence case, as the mockups", async ({ page }, info) => {
  test.setTimeout(240_000);
  const size = info.project.name === "mobile" ? 390 : 1440;
  await page.goto("/control/sign-in");
  await page.getByTestId("demo-card").getByRole("link", { name: "Open demo" }).click();
  await expect(page).toHaveURL(/\/control\/merchant(\/overview)?$/);
  await page.waitForLoadState("load");
  for (const [name, path] of [["wallets", "/control/merchant/wallets?tab=deposit"]] as const) {
    await page.goto(path);
    const th = page.locator("table thead th").first();
    await expect(th).toBeVisible({ timeout: 60_000 });
    await page.waitForLoadState("load");
    const style = await th.evaluate((el) => { const c = getComputedStyle(el); return { transform: c.textTransform, weight: c.fontWeight, spacing: c.letterSpacing }; });
    expect(style, `${name}: header as written, weight 500, no letter-spacing`).toEqual({ transform: "none", weight: "500", spacing: "normal" });
    for (const theme of ["dark", "light"]) {
      await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
      if (size === 1440 && name === "wallets") {
        const box = page.getByRole("columnheader", { name: /^Address/ }).first().locator("xpath=ancestor::div[contains(@class,'scroller')][1]");
        expect(await box.evaluate((el) => el.scrollWidth - el.clientWidth), `wallets (${theme}) needs no sideways scroll at 1440 px`).toBeLessThanOrEqual(0);
      }
      await expectNoAxeViolations(page, `demo ${name}, ${theme}`);
      await expectNoOverflow(page, `demo ${name}, ${theme}`);
      if (dir) await page.screenshot({ path: `${dir}/${size}-demo-${name}-headers-${theme}.png` });
    }
  }
});
