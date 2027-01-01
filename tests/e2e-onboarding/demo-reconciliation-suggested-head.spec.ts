import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow } from "../e2e-merchant/helpers";
import { ensureSampleCompany } from "./sample-company";
import { serverErrorsSince, serverErrorMark } from "./server-errors";

/*
 * B366 (mockup 04-reconciliation-dark: "Suggested matches … deterministic rules first, then tolerance rules", then the
 * table straight away): the suggestions' search box and Columns end the card's title row, so there is no tools row
 * ("Filter suggestions… · 3 rows · Columns") between the title and the table. At 1440 px title, note, search and
 * Columns are one line; the search still filters and Columns still opens. Desktop 1440 and phone 390, both themes: axe
 * clean, no sideways scroll. Fails on the old build (a tools row sat above the table). DEMO_SCREENSHOT_DIR=<dir> saves
 * screenshots.
 */
const dir = process.env.DEMO_SCREENSHOT_DIR;
test.beforeAll(ensureSampleCompany);
let mark = 0;
test.beforeEach(async () => { mark = await serverErrorMark(); });
test.afterEach(async () => { expect(await serverErrorsSince(mark), "the server threw no error while the demo was read").toEqual([]); });

test("demo reconciliation: Suggested matches has its search and Columns on the title row, as mockup 04", async ({ page }, info) => {
  test.setTimeout(240_000);
  const size = info.project.name === "mobile" ? 390 : 1440;
  await page.goto("/control/sign-in");
  await page.getByTestId("demo-card").getByRole("link", { name: "Open demo" }).click();
  await expect(page).toHaveURL(/\/control\/merchant(\/overview)?$/);
  await page.waitForLoadState("load");
  await page.goto("/control/merchant/reconciliation");
  const sec = page.getByTestId("suggested-matches");
  await expect(sec.getByTestId("wb-suggestion").first()).toBeVisible({ timeout: 60_000 });
  await page.waitForLoadState("load");
  const head = sec.locator("header");
  const tools = sec.getByTestId("wb-sug-tools");
  await expect(sec.locator("[data-dt-tools]"), "no tools row above the suggestions table").toHaveCount(0);
  const search = tools.getByRole("searchbox", { name: "Filter suggestions" });
  const columns = tools.getByRole("button", { name: "Columns" });
  await expect(search).toBeVisible();
  await expect(columns).toBeVisible();
  const h = (await head.boundingBox())!, thead = (await sec.locator("thead").boundingBox())!;
  expect(thead.y - (h.y + h.height), "the table starts right under the title row").toBeLessThanOrEqual(12);
  if (size === 1440) {
    const mid = async (l: import("@playwright/test").Locator) => { const b = (await l.boundingBox())!; return b.y + b.height / 2; };
    const t = await mid(head.getByRole("heading", { name: "Suggested matches" }));
    for (const [name, l] of [["the order note", sec.getByTestId("wb-suggestion-order")], ["the search box", search], ["Columns", columns]] as const) {
      expect(Math.abs((await mid(l)) - t), `${name} on the title row at 1440 px`).toBeLessThanOrEqual(6);
    }
    expect((await search.boundingBox())!.width, "the search box has room for its hint").toBeGreaterThanOrEqual(120);
  }
  // the search still filters, and an empty search brings every row back
  const before = await sec.getByTestId("wb-suggestion").count();
  await search.fill("no such thing zzz");
  await expect(sec.getByTestId("wb-suggestion")).toHaveCount(0);
  await search.fill("");
  await expect(sec.getByTestId("wb-suggestion")).toHaveCount(before);
  await columns.click();
  await expect(tools.getByRole("group", { name: "Show columns" })).toBeVisible();
  await columns.click();
  for (const theme of ["dark", "light"]) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await expectNoAxeViolations(page, `demo suggested matches head, ${theme}`);
    await expectNoOverflow(page, `demo suggested matches head, ${theme}`);
    if (dir) await sec.screenshot({ path: `${dir}/${size}-demo-suggested-head-${theme}.png` });
  }
});
