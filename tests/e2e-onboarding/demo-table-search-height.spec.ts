import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow } from "../e2e-merchant/helpers";
import { ensureSampleCompany } from "./sample-company";
import { serverErrorsSince, serverErrorMark } from "./server-errors";
import { showFilters } from "../phone-filters";

/*
 * B336 (mockup 02-transactions-dark: the search box is as tall as the filter pills beside it): a list's own search
 * box and its Columns button are 36 px, the height of the filter pills. Checked on the demo's Invoices (next to its
 * Entity / Currency pills) and Wallets, in both themes, with axe and no page overflow. Fails on the old build (the
 * search box was 29 px). DEMO_SCREENSHOT_DIR=<dir> saves screenshots.
 */
const dir = process.env.DEMO_SCREENSHOT_DIR;
test.beforeAll(ensureSampleCompany);
let mark = 0;
test.beforeEach(async () => { mark = await serverErrorMark(); });
test.afterEach(async () => { expect(await serverErrorsSince(mark), "the server threw no error while the demo was read").toEqual([]); });

const height = async (l: import("@playwright/test").Locator) => Math.round((await l.boundingBox())?.height ?? 0);

test("demo lists: the search box is as tall as the filter pills", async ({ page }, info) => {
  test.setTimeout(240_000);
  const size = info.project.name === "mobile" ? 390 : 1440;
  await page.goto("/control/sign-in");
  await page.getByTestId("demo-card").getByRole("link", { name: "Open demo" }).click();
  await expect(page).toHaveURL(/\/control\/merchant(\/overview)?$/);
  await page.waitForLoadState("load");
  for (const [name, path, search] of [["invoices", "/control/merchant/invoices", "Search invoices"], ["wallets", "/control/merchant/wallets?tab=deposit", "Search wallets"]] as const) {
    await page.goto(path);
    const box = page.getByRole("searchbox", { name: search });
    await expect(box).toBeVisible({ timeout: 60_000 });
    await page.waitForLoadState("load");
    expect(await height(box), `${name}: the search box is 36 px`).toBe(36);
    if (name === "invoices") {
      // B365: on a phone the Entity pill is folded behind "Filters"; open it first
      await showFilters(page);
      const pill = page.locator("form[aria-label='Filter invoices'] select#f-entity").locator("xpath=..");
      expect(await height(box), "invoices: the search box is as tall as the Entity pill").toBe(await height(pill));
    }
    const cols = page.getByRole("button", { name: /^Columns/ }).first();
    if (await cols.count()) expect(await height(cols), `${name}: the Columns button is 36 px`).toBe(36);
    for (const theme of ["dark", "light"]) {
      await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
      await expectNoAxeViolations(page, `demo ${name}, ${theme}`);
      await expectNoOverflow(page, `demo ${name}, ${theme}`);
      if (dir) await page.screenshot({ path: `${dir}/${size}-demo-${name}-search-${theme}.png` });
    }
  }
});
