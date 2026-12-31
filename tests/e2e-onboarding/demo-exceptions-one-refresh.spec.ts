import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow } from "../e2e-merchant/helpers";
import { ensureSampleCompany } from "./sample-company";
import { serverErrorsSince, serverErrorMark } from "./server-errors";

/*
 * B361 (mockup 05-exceptions-dark: "Workspace / Exceptions", "Exceptions 14 open · 38,420.15 USD" with only Export CSV on
 * the title row; the sync status lives in the top bar): the demo's Exceptions showed "Updated just now ⟳" twice at
 * 1440 px, once in the top bar and once on the title row (and ran two refresh timers). Now there is one, in the top bar,
 * and nothing besides Export CSV on the title row. Dark and light at 1440 px, the phone at 390 px; axe and no sideways
 * scroll. DEMO_SCREENSHOT_DIR=<dir> saves screenshots.
 */
const dir = process.env.DEMO_SCREENSHOT_DIR;
test.beforeAll(ensureSampleCompany);
let mark = 0;
test.beforeEach(async () => { mark = await serverErrorMark(); });
test.afterEach(async () => { expect(await serverErrorsSince(mark), "the server threw no error while the demo was read").toEqual([]); });

test("demo Exceptions: one 'Updated' status, in the top bar, as mockup 05", async ({ page }, info) => {
  test.setTimeout(240_000);
  const phone = info.project.name === "mobile";
  await page.goto("/control/sign-in");
  await page.getByTestId("demo-card").getByRole("link", { name: "Open demo" }).click();
  await expect(page).toHaveURL(/\/control\/merchant(\/overview)?$/);
  await page.waitForLoadState("load");
  await page.goto("/control/merchant/exceptions");
  await expect(page.getByTestId("exception-tabs")).toBeVisible({ timeout: 60_000 });
  // exactly one refresh control on the page: the top bar's
  await expect(page.getByTestId("live-refresh")).toHaveCount(1);
  await expect(page.locator("main [data-testid=live-refresh]")).toHaveCount(0);
  if (!phone) await expect(page.getByTestId("live-refresh")).toBeVisible();
  // the title row holds the title and, at most, Export CSV
  const row = await page.evaluate(() => {
    const h1 = document.querySelector("h1")!;
    return [...h1.parentElement!.children].filter((c) => c !== h1).map((c) => c.getAttribute("data-testid"));
  });
  expect(row.every((t) => t === "export-exceptions-csv"), `title row holds only Export CSV, got ${JSON.stringify(row)}`).toBe(true);
  for (const theme of ["dark", "light"]) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await expectNoAxeViolations(page, `demo exceptions one refresh, ${theme}`);
    await expectNoOverflow(page, `demo exceptions one refresh, ${theme}`);
    if (dir) await page.screenshot({ path: `${dir}/${phone ? 390 : 1440}-demo-exceptions-one-refresh-${theme}.jpg`, type: "jpeg", quality: 80 });
  }
});
