import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow } from "../e2e-merchant/helpers";
import { ensureSampleCompany } from "./sample-company";
import { serverErrorsSince, serverErrorMark } from "./server-errors";

/*
 * B333 (mockup 05-exceptions-dark: "Type: Any ▾ · Owner ▾ · SLA ▾ … View: My queue ▾ · Columns" on one row): in the demo
 * workspace, Exceptions shows the filters at the left and "View" and "Columns" at the right of the same row at 1440 px,
 * in dark and light; on a phone the right group wraps under the filters and starts at the left. There is one Columns
 * button only (none left above the table), axe and no page overflow. DEMO_SCREENSHOT_DIR=<dir> saves screenshots.
 * B348 (mockup 05: "Search exceptions" first on that row): the queue's search box opens the filter row, left of Type,
 * as tall as the pills, and still filters the rows; no tools row is left above the table.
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
  const search = row.getByRole("searchbox", { name: "Search exceptions" });
  await expect(search).toBeVisible();
  if (phone) {
    // B363: on a phone the filter pills fold behind one "Filters" button, so the table starts near the top
    const toggle = row.getByTestId("phone-filters-toggle");
    await expect(type).toBeHidden();
    await expect(toggle).toHaveText("Filters");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    const [sb, tb, vb, firstRow] = await Promise.all([search.boundingBox(), toggle.boundingBox(), view.boundingBox(), page.getByTestId("exception-row").first().boundingBox()]);
    expect(Math.abs(tb!.y + tb!.height / 2 - (vb!.y + vb!.height / 2)), "Filters on the View row").toBeLessThan(4);
    expect(tb!.y, "Filters under the search box").toBeGreaterThan(sb!.y + sb!.height - 1);
    expect(firstRow!.y - (sb!.y + sb!.height), "the table starts within two rows of the search box").toBeLessThan(200);
    await expectNoAxeViolations(page, "demo exceptions, filters folded");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(toggle).toHaveText("Hide filters");
  } else {
    await expect(row.getByTestId("phone-filters-toggle")).toBeHidden();
  }
  await expect(type).toBeVisible();
  await expect(view).toBeVisible();
  await expect(columns).toBeVisible();
  // the table's own tools keep the search but no second Columns button
  await expect(page.getByRole("region", { name: "Open exceptions table" }).getByRole("button", { name: "Columns" })).toHaveCount(0);
  for (const theme of ["dark", "light"]) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    // wait for the theme's colour transitions to end, so axe reads the settled colours (as B328's check does)
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    const [t, v, c, q] = await Promise.all([type, view, columns, search].map((l) => l.boundingBox()));
    if (!t || !v || !c || !q) throw new Error("toolbar parts not laid out");
    expect(Math.abs(q.height - 36), `the search box is as tall as the pills (${theme})`).toBeLessThan(2);
    const mid = (b: { y: number; height: number }) => b.y + b.height / 2;
    if (phone) {
      // B363: View sits beside the "Filters" button; the opened filters come under them, from the left edge
      const r = (await row.boundingBox())!;
      const form = (await row.getByTestId("type-filter").boundingBox())!;
      expect(form.x - r.x, `the opened filters start at the left on a phone (${theme})`).toBeLessThan(4);
      expect(mid(t), `the opened filters under View on a phone (${theme})`).toBeGreaterThan(mid(v));
    } else {
      expect(Math.abs(mid(v) - mid(t)), `View on the filters' row (${theme})`).toBeLessThan(4);
      expect(Math.abs(mid(c) - mid(t)), `Columns on the filters' row (${theme})`).toBeLessThan(4);
      expect(c.x, `Columns at the right of View (${theme})`).toBeGreaterThan(v.x);
      expect(Math.abs(mid(q) - mid(t)), `the search box on the filters' row (${theme})`).toBeLessThan(4);
      expect(q.x + q.width, `the search box left of Type (${theme})`).toBeLessThanOrEqual(t.x);
      const apply = (await row.getByRole("button", { name: "Apply filters" }).boundingBox())!;
      expect(Math.abs(mid(apply) - mid(t)), `Apply filters on the same row (${theme})`).toBeLessThan(4);
      expect(t.width, `the Type pill is as wide as "Any", not its longest choice (${theme})`).toBeLessThan(120);
    }
    await expectNoAxeViolations(page, `demo exceptions toolbar, ${theme}`);
    await expectNoOverflow(page, `demo exceptions toolbar, ${theme}`);
    if (dir) await page.screenshot({ path: `${dir}/${phone ? 390 : 1440}-demo-exceptions-${theme}.jpg`, type: "jpeg", quality: 80, fullPage: !phone });
  }
  // the search box still filters the queue from the filter row, and Enter in it does not submit the filters
  const rows = page.getByTestId("exception-row");
  const before = await rows.count();
  const firstId = ((await rows.first().innerText()).match(/EX-[A-Za-z0-9-]+/) ?? [""])[0];
  expect(firstId, "the first row has an exception id").not.toBe("");
  await search.fill(firstId);
  await search.press("Enter");
  await expect(page).toHaveURL(/\/control\/merchant\/exceptions$/);
  await expect(rows.first()).toContainText(firstId);
  expect(await rows.count(), "the search narrowed the rows").toBeLessThan(Math.max(before, 2));
  await search.fill("");
  // the Columns menu still works from its new place, on screen even on a 320 px phone
  if (phone) await page.setViewportSize({ width: 320, height: page.viewportSize()!.height });
  await columns.click();
  await expect(page.getByRole("group", { name: "Show columns" })).toBeVisible();
  const last = page.getByRole("checkbox", { name: "Suggested resolution" });
  await last.scrollIntoViewIfNeeded();
  await expect(last, "the whole Columns menu is on screen").toBeInViewport({ ratio: 1 });
});
