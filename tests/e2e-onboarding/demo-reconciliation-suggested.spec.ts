import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow } from "../e2e-merchant/helpers";
import { ensureSampleCompany } from "./sample-company";
import { serverErrorsSince, serverErrorMark } from "./server-errors";

/*
 * B339 (mockup 04-reconciliation-dark Suggested matches: "Juniper Labs · 2,500.00 USDC" on one line a row): at
 * 1440 px every suggestion's payment (sender and amount) is on one line, the reason still fits two lines (B305) and the
 * table needs no sideways scroll. B393: from 1200 px the reason is on one line too, every row the same height. On a
 * phone B303's one wrap point before the amount still applies. Both themes, axe and no page overflow. DEMO_SCREENSHOT_DIR=<dir> saves screenshots.
 */
const dir = process.env.DEMO_SCREENSHOT_DIR;
test.beforeAll(ensureSampleCompany);
let mark = 0;
test.beforeEach(async () => { mark = await serverErrorMark(); });
test.afterEach(async () => { expect(await serverErrorsSince(mark), "the server threw no error while the demo was read").toEqual([]); });

test("demo reconciliation: a suggestion's payment on one line at 1440 px, as mockup 04", async ({ page }, info) => {
  test.setTimeout(240_000);
  const size = info.project.name === "mobile" ? 390 : 1440;
  await page.goto("/control/sign-in");
  await page.getByTestId("demo-card").getByRole("link", { name: "Open demo" }).click();
  await expect(page).toHaveURL(/\/control\/merchant(\/overview)?$/);
  // let Overview finish streaming first: leaving mid-stream makes the server log an aborted render, which afterEach counts
  await page.waitForLoadState("load");
  await page.goto("/control/merchant/reconciliation");
  const sug = page.getByTestId("suggested-matches");
  await expect(sug.getByTestId("wb-suggestion-payment").first()).toBeVisible({ timeout: 60_000 });
  await page.waitForLoadState("load");
  const cells = sug.getByTestId("wb-suggestion-payment");
  expect(await cells.count()).toBeGreaterThan(0);
  const tops = await cells.evaluateAll((cs) => cs.map((c) => new Set([...c.querySelectorAll("*")].flatMap((e) => [...e.getClientRects()].map((r) => Math.round(r.top)))).size));
  if (size === 1440) {
    expect(tops.filter((n) => n !== 1), "every suggestion's payment on one line at 1440 px").toEqual([]);
    const scroller = sug.locator("table").first().locator("xpath=ancestor::div[contains(@class,'scroller')][1]");
    expect(await scroller.evaluate((el) => el.scrollWidth - el.clientWidth), "the suggestions table needs no sideways scroll").toBeLessThanOrEqual(0);
  }
  if (size === 1440) {
    // B394 (mockup 04 Unmatched payments "2,487.60 USDT"): every listed token's amount on one line ("Unlisted token"
    // may still wrap, B204), and the list still fits its card
    const pays = page.getByTestId("unmatched-payments");
    const amountLines = await pays.locator('[data-testid="wb-payment-amount"]:not([data-long-token])').evaluateAll((cs) => cs.map((c) => new Set([...c.querySelectorAll("span")].map((e) => Math.round(e.getBoundingClientRect().top))).size));
    expect(amountLines.length).toBeGreaterThan(0);
    expect(amountLines.filter((n) => n !== 1), "every listed token's amount on one line at 1440 px").toEqual([]);
    const side = pays.locator("table").first().locator("xpath=ancestor::div[contains(@class,'scroller')][1]");
    expect(await side.evaluate((el) => el.scrollWidth - el.clientWidth), "Unmatched payments needs no sideways scroll").toBeLessThanOrEqual(0);
    if (dir) await pays.screenshot({ path: `${dir}/1440-demo-unmatched-payments-dark.png` });
  }
  const lines = await sug.getByTestId("wb-suggestion-reason").evaluateAll((cs) => cs.map((c) => {
    const words = c.querySelector('[aria-hidden="true"]') as HTMLElement, h = parseFloat(getComputedStyle(words).lineHeight);
    return Math.round(words.getBoundingClientRect().height / h);
  }));
  expect(lines.filter((n) => n > 2), "every short reason on at most two lines").toEqual([]);
  if (size === 1440) {
    // B393 (mockup 04: every suggestion one line a row): the reason too, in the column's spare width; the full sentence
    // is still the cell's title, and nothing is cut at all while the words fit
    expect(lines.filter((n) => n !== 1), "every short reason on one line at 1440 px").toEqual([]);
    const cut = await sug.getByTestId("wb-suggestion-reason").evaluateAll((cs) => cs.map((c) => ({ over: c.scrollWidth - c.clientWidth, title: c.getAttribute("title") ?? "" })));
    expect(cut.filter((c) => c.title.length === 0), "every reason keeps its full sentence on hover").toEqual([]);
    info.annotations.push({ type: "reasons cut with …", description: `${cut.filter((c) => c.over > 0).length} of ${cut.length}` });
    // …and what is cut is only agreeing evidence: a row to review opens with what speaks against the match
    const agree = ["Paid to its invoice address", "Sender wallet on file", "Within tolerance", "In date window", "Network as asked"];
    const review = await sug.locator("tbody tr").evaluateAll((rs) => rs.filter((r) => r.querySelector("button[data-rule='review']"))
      .map((r) => (r.querySelector("[data-testid='wb-suggestion-reason'] [aria-hidden='true']")?.textContent ?? "").split(" · ")[0]));
    expect(review.length, "the demo has suggestions to review").toBeGreaterThan(0);
    expect(review.filter((first) => agree.includes(first)), "a row to review opens with what speaks against it").toEqual([]);
    const rows = await sug.locator("tbody tr").evaluateAll((rs) => rs.map((r) => Math.round(r.getBoundingClientRect().height)));
    expect(Math.max(...rows) - Math.min(...rows), "every suggestion row the same height").toBeLessThanOrEqual(1);
  }
  for (const theme of ["dark", "light"]) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await expectNoAxeViolations(page, `demo reconciliation suggestions, ${theme}`);
    await expectNoOverflow(page, `demo reconciliation suggestions, ${theme}`);
    if (dir) { await sug.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${dir}/${size}-demo-reconciliation-suggested-${theme}.png` }); }
  }
});
