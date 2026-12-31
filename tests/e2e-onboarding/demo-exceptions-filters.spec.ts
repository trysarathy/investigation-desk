import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow } from "../e2e-merchant/helpers";
import { ensureSampleCompany } from "./sample-company";
import { serverErrorsSince, serverErrorMark } from "./server-errors";

/*
 * B333 (mockup 05-exceptions-dark: "Type: Any ▾ · Owner ▾ · SLA ▾ … View: My queue ▾ · Columns" on one row): in the demo
 * workspace, Exceptions shows the filters at the left and "View" and "Columns" at the right of the same row at 1440 px,
 * in dark and light; on a phone the right group wraps under the filters and starts at the left. There is one Columns
 * button only (none left above the table), axe and no page overflow. DEMO_SCREENSHOT_DIR=<dir> saves screenshots.
 */
const dir = process.env.DEMO_SCREENSHOT_DIR;
test.beforeAll(ensureSampleCompany);
let mark = 0;
test.beforeEach(async () => { mark = await serverErrorMark(); });
test.afterEach(async () => { expect(await serverErrorsSince(mark), "the server threw no error while the demo was read").toEqual([]); });

test("demo Exceptions: filters, View and Columns on one row", async ({ page }, info) => {
  test.setTimeout(240_000);
  const phone = info.project.name === "mobile";
  await page.goto("/control/sign-in");
  await page.getByTestId("demo-card").getByRole("link", { name: "Open demo" }).click();
  await expect(page).toHaveURL(/\/control\/merchant(\/overview)?$/);
  // B289: let the Overview finish streaming before leaving it, or Node logs "transformAlgorithm is not a function"
  await page.waitForLoadState("load");
  await page.goto("/control/merchant/exceptions");
  await page.waitForLoadState("load");
  const row = page.getByTestId("exceptions-toolbar-row");
  const type = row.getByLabel("Type", { exact: true });
  const view = row.getByTestId("exceptions-view-columns").locator("summary").first();
  const columns = row.getByRole("button", { name: "Columns" });
  await expect(type).toBeVisible();
  await expect(view).toBeVisible();
  await expect(columns).toBeVisible();
  // the table's own tools keep the search but no second Columns button
  await expect(page.getByRole("region", { name: "Open exceptions table" }).getByRole("button", { name: "Columns" })).toHaveCount(0);
  for (const theme of ["dark", "light"]) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    // wait for the theme's colour transitions to end, so axe reads the settled colours (as B328's check does)
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    const [t, v, c] = await Promise.all([type, view, columns].map((l) => l.boundingBox()));
    if (!t || !v || !c) throw new Error("toolbar parts not laid out");
    const mid = (b: { y: number; height: number }) => b.y + b.height / 2;
    if (phone) {
      // the right group wraps under the filters and starts at the left edge of the row
      const r = (await row.boundingBox())!;
      expect(v.x - r.x, `View starts at the left on a phone (${theme})`).toBeLessThan(4);
      expect(mid(v), `View under the filters on a phone (${theme})`).toBeGreaterThan(mid(t));
    } else {
      expect(Math.abs(mid(v) - mid(t)), `View on the filters' row (${theme})`).toBeLessThan(4);
      expect(Math.abs(mid(c) - mid(t)), `Columns on the filters' row (${theme})`).toBeLessThan(4);
      expect(c.x, `Columns at the right of View (${theme})`).toBeGreaterThan(v.x);
      const apply = (await row.getByRole("button", { name: "Apply filters" }).boundingBox())!;
      expect(Math.abs(mid(apply) - mid(t)), `Apply filters on the same row (${theme})`).toBeLessThan(4);
      expect(t.width, `the Type pill is as wide as "Any", not its longest choice (${theme})`).toBeLessThan(120);
    }
    await expectNoAxeViolations(page, `demo exceptions toolbar, ${theme}`);
    await expectNoOverflow(page, `demo exceptions toolbar, ${theme}`);
    if (dir) await page.screenshot({ path: `${dir}/${phone ? 390 : 1440}-demo-exceptions-${theme}.jpg`, type: "jpeg", quality: 80, fullPage: !phone });
  }
  // the Columns menu still works from its new place, on screen even on a 320 px phone
  if (phone) await page.setViewportSize({ width: 320, height: page.viewportSize()!.height });
  await columns.click();
  await expect(page.getByRole("group", { name: "Show columns" })).toBeVisible();
  const last = page.getByRole("checkbox", { name: "Suggested resolution" });
  await last.scrollIntoViewIfNeeded();
  await expect(last, "the whole Columns menu is on screen").toBeInViewport({ ratio: 1 });
});
