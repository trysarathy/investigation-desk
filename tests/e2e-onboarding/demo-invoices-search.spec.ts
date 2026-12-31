import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow } from "../e2e-merchant/helpers";
import { ensureSampleCompany } from "./sample-company";
import { serverErrorsSince, serverErrorMark } from "./server-errors";
import { showFilters } from "../phone-filters";

/*
 * B349 (mockup 02-transactions-dark: the search box opens the filter row, as tall as the pills; Exceptions does the same
 * since B348): in the demo workspace Invoices shows "Search invoices" first on the row with Entity, Currency, "Apply
 * filters" and "Columns" at 1440 px, in dark and light, and no tools row with a second search box is left above the
 * table. The box still narrows the rows, and Enter in it does not submit the filter form. Phone (390 px): the row wraps,
 * the box takes the full width, nothing overflows. DEMO_SCREENSHOT_DIR=<dir> saves screenshots.
 */
const dir = process.env.DEMO_SCREENSHOT_DIR;
test.beforeAll(ensureSampleCompany);
let mark = 0;
test.beforeEach(async () => { mark = await serverErrorMark(); });
test.afterEach(async () => { expect(await serverErrorsSince(mark), "the server threw no error while the demo was read").toEqual([]); });

test("demo Invoices: the search box opens the filter row, as mockup 02", async ({ page }, info) => {
  test.setTimeout(240_000);
  const phone = info.project.name === "mobile";
  await page.goto("/control/sign-in");
  await page.getByTestId("demo-card").getByRole("link", { name: "Open demo" }).click();
  await expect(page).toHaveURL(/\/control\/merchant(\/overview)?$/);
  // B289: let the Overview finish streaming before leaving it
  await page.waitForLoadState("load");
  await page.goto("/control/merchant/invoices");
  await page.waitForLoadState("load");
  const row = page.getByTestId("invoices-toolbar-row");
  const search = row.getByRole("searchbox", { name: "Search invoices" });
  const entity = row.getByLabel("Entity").locator("xpath=..");
  const columns = row.getByRole("button", { name: "Columns" });
  await expect(search, "the table's search box is in the filter row").toBeVisible();
  await expect(columns).toBeVisible();
  expect(await page.getByRole("searchbox", { name: "Search invoices" }).count(), "one search box on the page").toBe(1);
  // B365: on a phone the Entity / Currency pills fold behind "Filters"; open them to measure the Entity pill
  await showFilters(page);
  for (const theme of ["dark", "light"]) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    const [q, e, c, bar] = await Promise.all([search, entity, columns, row].map((l) => l.boundingBox()));
    if (!q || !e || !c || !bar) throw new Error("toolbar parts not laid out");
    expect(Math.abs(q.height - e.height), `the search box is as tall as the Entity pill (${theme})`).toBeLessThanOrEqual(1);
    const mid = (b: { y: number; height: number }) => b.y + b.height / 2;
    if (phone) {
      expect(Math.abs(q.width - bar.width), `on a phone the search box takes the row's width (${theme})`).toBeLessThanOrEqual(2);
    } else {
      expect(Math.abs(mid(q) - mid(e)), `the search box on the filters' row (${theme})`).toBeLessThan(4);
      expect(Math.abs(mid(c) - mid(e)), `Columns stays on the filters' row (${theme})`).toBeLessThan(4);
      expect(q.x + q.width, `the search box left of Entity (${theme})`).toBeLessThanOrEqual(e.x);
      expect(Math.abs(q.x - bar.x), `the search box opens the row (${theme})`).toBeLessThanOrEqual(1);
    }
    await expectNoAxeViolations(page, `demo invoices search, ${theme}`);
    await expectNoOverflow(page, `demo invoices search, ${theme}`);
    if (dir) await page.screenshot({ path: `${dir}/${phone ? 390 : 1440}-demo-invoices-search-${theme}.jpg`, type: "jpeg", quality: 80, fullPage: phone });
  }
  // the box still filters the table, and Enter in it does not submit the filters
  const body = page.getByRole("table", { name: "Invoices" }).locator("tbody tr");
  const before = await body.count();
  const first = ((await body.first().innerText()).split(/\s+/).find((w) => /\d/.test(w)) ?? "").trim();
  expect(first, "the first row has an invoice number").not.toBe("");
  await search.fill(first);
  await search.press("Enter");
  await expect(page).toHaveURL(/\/control\/merchant\/invoices$/);
  await expect(body.first()).toContainText(first);
  expect(await body.count(), "the search narrowed the rows").toBeLessThan(Math.max(before, 2));
});
