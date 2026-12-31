import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow } from "../e2e-merchant/helpers";
import { ensureSampleCompany } from "./sample-company";
import { serverErrorsSince, serverErrorMark } from "./server-errors";

/*
 * B354 (mockup 04-reconciliation-dark: "Chain: Any ▾ · Counterparty ▾ · + Filter" and "Customer ▾ · Due ▾", then the
 * table right under them): each workbench list's search box and Columns sit on its filter row, so there is no second
 * row ("Filter payments… · 30 rows · Columns") between the filters and the table. At 1440 px the whole row is one line;
 * the search still filters the list and Columns still opens. Desktop 1440 and phone 390, both themes: axe clean, no
 * sideways scroll. DEMO_SCREENSHOT_DIR=<dir> saves screenshots.
 */
const dir = process.env.DEMO_SCREENSHOT_DIR;
test.beforeAll(ensureSampleCompany);
let mark = 0;
test.beforeEach(async () => { mark = await serverErrorMark(); });
test.afterEach(async () => { expect(await serverErrorsSince(mark), "the server threw no error while the demo was read").toEqual([]); });

test("demo reconciliation: search and Columns on each list's filter row, as mockup 04", async ({ page }, info) => {
  test.setTimeout(240_000);
  const size = info.project.name === "mobile" ? 390 : 1440;
  await page.goto("/control/sign-in");
  await page.getByTestId("demo-card").getByRole("link", { name: "Open demo" }).click();
  await expect(page).toHaveURL(/\/control\/merchant(\/overview)?$/);
  await page.waitForLoadState("load");
  await page.goto("/control/merchant/reconciliation");
  await expect(page.getByTestId("wb-payment").first()).toBeVisible({ timeout: 60_000 });
  await page.waitForLoadState("load");
  for (const [card, tools, label, rowId] of [["unmatched-payments", "wb-pay-tools", "Filter payments", "wb-payment"], ["open-invoices", "wb-inv-tools", "Filter invoices", "wb-invoice"]] as const) {
    const sec = page.getByTestId(card);
    const row = page.getByTestId(tools);
    await expect(sec.locator("[data-dt-tools]"), `${card}: no second tools row above the table`).toHaveCount(0);
    const search = row.getByRole("searchbox", { name: label });
    const columns = row.getByRole("button", { name: "Columns" });
    await expect(search).toBeVisible();
    await expect(columns).toBeVisible();
    const rowBox = (await row.boundingBox())!, head = (await sec.locator("thead").boundingBox())!;
    expect(head.y - (rowBox.y + rowBox.height), `${card}: the table starts right under the filter row`).toBeLessThanOrEqual(12);
    if (size === 1440) {
      const kids = await row.evaluate((el) => [...el.children].filter((c) => (c as HTMLElement).offsetHeight > 0).map((c) => Math.round(c.getBoundingClientRect().top + c.getBoundingClientRect().height / 2)));
      expect(Math.max(...kids) - Math.min(...kids), `${card}: filters, search and Columns on one line at 1440 px`).toBeLessThanOrEqual(4);
      const s = (await search.boundingBox())!;
      expect(s.width, `${card}: the search box has room for its hint`).toBeGreaterThanOrEqual(120);
    }
    // no name runs into the next column's text (at 390 px the name column used to shrink to nothing and overlap Amount)
    const overlaps = await sec.locator("tbody tr").evaluateAll((trs) => trs.slice(0, 12).flatMap((tr) => {
      const th = tr.querySelector("th");
      if (!th) return [];
      const edge = th.getBoundingClientRect().right;
      // how far each element's text reaches on screen: a clipped ("…") element stops at its own box
      const reach = [...th.querySelectorAll<HTMLElement>("*")].map((e) => {
        const r = e.getBoundingClientRect();
        return getComputedStyle(e).overflowX === "hidden" ? r.right : r.left + e.scrollWidth;
      });
      return reach.some((x) => x > edge + 1) ? [(th.textContent ?? "").trim()] : [];
    }));
    expect(overlaps, `${card}: no name overlaps the next column`).toEqual([]);
    // the search still filters this list, and an empty search brings every row back
    const before = await sec.getByTestId(rowId).count();
    await search.fill("no such thing zzz");
    await expect(sec.getByTestId(rowId)).toHaveCount(0);
    await search.fill("");
    await expect(sec.getByTestId(rowId)).toHaveCount(before);
    await columns.click();
    await expect(row.getByRole("group", { name: "Show columns" })).toBeVisible();
    await columns.click();
  }
  for (const theme of ["dark", "light"]) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await expectNoAxeViolations(page, `demo reconciliation tools row, ${theme}`);
    await expectNoOverflow(page, `demo reconciliation tools row, ${theme}`);
    if (dir) await page.screenshot({ path: `${dir}/${size}-demo-reconciliation-tools-row-${theme}.png` });
  }
});
