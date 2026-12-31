import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow } from "../e2e-merchant/helpers";
import { ensureSampleCompany } from "./sample-company";
import { serverErrorsSince, serverErrorMark } from "./server-errors";
import { showFilters } from "../phone-filters";

/*
 * B334 (mockup 02-transactions-dark: the filter pills at the left and "Columns" at the right of one row, all one height):
 * in the demo workspace at 1440 px the Invoices "Columns" button sits on the same row as the Entity / Currency pills and
 * "Apply filters", at the right edge, as tall as the pills. Before B334 it sat on a second row with the table's search box.
 * Phone (390 px, B365): the Entity / Currency pills fold behind one "Filters" button on the Columns row, under the search
 * box; opened, they come under that row from the left edge. Nothing overflows. DEMO_SCREENSHOT_DIR=<dir> saves screenshots.
 */
const dir = process.env.DEMO_SCREENSHOT_DIR;
test.beforeAll(ensureSampleCompany);
let mark = 0;
test.beforeEach(async () => { mark = await serverErrorMark(); });
test.afterEach(async () => { expect(await serverErrorsSince(mark), "the server threw no error while the demo was read").toEqual([]); });

test("demo Invoices: the filters and Columns are one row, as mockup 02", async ({ page }, info) => {
  test.setTimeout(240_000);
  const size = info.project.name === "mobile" ? 390 : 1440;
  await page.goto("/control/sign-in");
  await page.getByTestId("demo-card").getByRole("link", { name: "Open demo" }).click();
  await expect(page).toHaveURL(/\/control\/merchant(\/overview)?$/);
  await page.waitForLoadState("load");
  await page.goto("/control/merchant/invoices");
  const row = page.getByTestId("invoices-toolbar-row");
  const columns = row.getByTestId("invoices-view-columns").getByRole("button", { name: "Columns" });
  await expect(columns, "the table's Columns menu is in the filter row").toBeVisible();
  await page.waitForLoadState("load");
  expect(await page.getByRole("button", { name: "Columns" }).count(), "one Columns button on the page").toBe(1);
  const toggle = row.getByTestId("phone-filters-toggle");
  if (size === 390) {
    // B365: folded at first, so the table starts near the top; the button sits on the Columns row, under the search box
    await expect(toggle).toHaveText("Filters");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(row.getByTestId("invoices-filters")).toBeHidden();
    const [sb, tb, cb] = await Promise.all([page.getByTestId("invoices-search-slot").boundingBox(), toggle.boundingBox(), columns.boundingBox()]);
    expect(Math.abs(tb!.y + tb!.height / 2 - (cb!.y + cb!.height / 2)), "Filters on the Columns row").toBeLessThan(4);
    expect(tb!.y, "Filters under the search box").toBeGreaterThan(sb!.y + sb!.height - 1);
    await expectNoAxeViolations(page, "demo invoices, filters folded");
    await showFilters(page);
    await expect(toggle).toHaveText("Hide filters");
  } else {
    await expect(toggle, "no Filters button on a wide screen").toBeHidden();
  }
  const entity = (await row.getByLabel("Entity").locator("xpath=..").boundingBox())!;
  const apply = (await row.getByRole("button", { name: "Apply filters" }).boundingBox())!;
  const cols = (await columns.boundingBox())!;
  const bar = (await row.boundingBox())!;
  expect(Math.abs(cols.height - entity.height), "Columns is as tall as the Entity pill").toBeLessThanOrEqual(1);
  if (size === 1440) {
    // compare middles, within 2 px: until B332 (#678) gives "Apply filters" the pills' 36 px, that button is a little
    // taller, so the filter form is 3 px taller than the Columns group beside it (both pass at 1 px with #678)
    const mid = (b: { y: number; height: number }) => b.y + b.height / 2;
    expect(Math.abs(mid(cols) - mid(entity)), "Columns is on the same row as the pills at 1440 px").toBeLessThanOrEqual(2);
    expect(Math.abs(mid(apply) - mid(entity)), "Apply filters is on the same row as the pills").toBeLessThanOrEqual(1);
    expect(Math.abs(cols.x + cols.width - (bar.x + bar.width)), "Columns sits at the right end of the row").toBeLessThanOrEqual(1);
  } else {
    // B365: the opened filters come under the Filters / Columns row, from the left edge
    const form = (await row.getByTestId("invoices-filters").boundingBox())!;
    expect(form.x - bar.x, "the opened filters start at the left on a phone").toBeLessThan(4);
    expect(form.y, "the opened filters under the Columns row").toBeGreaterThan(cols.y + cols.height - 1);
  }
  // the menu still works from its new place
  await columns.click();
  await expect(page.getByRole("checkbox", { name: "Customer" })).toBeVisible();
  const menu = (await page.getByRole("group", { name: "Show columns" }).boundingBox())!;
  expect(menu.x, "the Columns menu starts on the screen").toBeGreaterThanOrEqual(0);
  expect(menu.x + menu.width, "the Columns menu ends on the screen").toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.keyboard.press("Escape");
  for (const theme of ["dark", "light"]) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    // wait for the colour transitions of the theme switch to end, or axe reads a colour half way
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await expectNoAxeViolations(page, `demo invoices filters, ${theme}`);
    await expectNoOverflow(page, `demo invoices filters, ${theme}`);
    if (dir) await page.screenshot({ path: `${dir}/${size}-demo-invoices-filters-${theme}.jpg`, type: "jpeg", quality: 80, fullPage: size !== 1440 });
  }
});
