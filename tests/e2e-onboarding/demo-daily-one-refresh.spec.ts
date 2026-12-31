import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow } from "../e2e-merchant/helpers";
import { ensureSampleCompany } from "./sample-company";
import { serverErrorsSince, serverErrorMark } from "./server-errors";

/*
 * B362 (as B361 for Exceptions; mockup 05-exceptions-dark puts the sync status in the top bar, not on the title row):
 * the demo's Daily report showed "Updated just now ⟳" twice at 1440 px, once in the top bar and once beside the title
 * (and ran two refresh timers). Now there is one, in the top bar, and nothing besides the title on its row. Dark and
 * light at 1440 px, the phone at 390 px; axe and no sideways scroll. DEMO_SCREENSHOT_DIR=<dir> saves screenshots.
 */
const dir = process.env.DEMO_SCREENSHOT_DIR;
test.beforeAll(ensureSampleCompany);
let mark = 0;
test.beforeEach(async () => { mark = await serverErrorMark(); });
test.afterEach(async () => { expect(await serverErrorsSince(mark), "the server threw no error while the demo was read").toEqual([]); });

test("demo Daily report: one 'Updated' status, in the top bar", async ({ page }, info) => {
  test.setTimeout(240_000);
  const phone = info.project.name === "mobile";
  await page.goto("/control/sign-in");
  await page.getByTestId("demo-card").getByRole("link", { name: "Open demo" }).click();
  await expect(page).toHaveURL(/\/control\/merchant(\/overview)?$/);
  await page.waitForLoadState("load");
  await page.goto("/control/merchant");
  await expect(page.getByRole("heading", { level: 1, name: "Daily report" })).toBeVisible({ timeout: 60_000 });
  // exactly one refresh control on the page: the top bar's
  await expect(page.getByTestId("live-refresh")).toHaveCount(1);
  await expect(page.locator("main [data-testid=live-refresh]")).toHaveCount(0);
  if (!phone) await expect(page.getByTestId("live-refresh")).toBeVisible();
  const row = await page.evaluate(() => {
    const h1 = [...document.querySelectorAll("h1")].find((h) => h.textContent === "Daily report")!;
    return h1.parentElement!.children.length;
  });
  expect(row, "the title row holds only the title").toBe(1);
  for (const theme of ["dark", "light"]) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await expectNoAxeViolations(page, `demo daily report one refresh, ${theme}`);
    await expectNoOverflow(page, `demo daily report one refresh, ${theme}`);
    if (dir) await page.screenshot({ path: `${dir}/${phone ? 390 : 1440}-demo-daily-one-refresh-${theme}.jpg`, type: "jpeg", quality: 80 });
  }
});
