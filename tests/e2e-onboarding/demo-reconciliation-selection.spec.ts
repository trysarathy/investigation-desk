import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow } from "../e2e-merchant/helpers";
import { ensureSampleCompany } from "./sample-company";
import { serverErrorsSince, serverErrorMark } from "./server-errors";

/*
 * B340 (mockup 04-reconciliation-dark selection bar: "Selected payment ⇄ Selected invoice | Difference", the note, then
 * Clear and the action, all on one row): at 1440 px, once a suggested pair is compared, the actions sit on the same row
 * as the pair instead of a second row, and the bar keeps inside its card. On a phone everything stacks with no sideways
 * scroll. Both themes, axe and no page overflow. DEMO_SCREENSHOT_DIR=<dir> saves screenshots.
 */
const dir = process.env.DEMO_SCREENSHOT_DIR;
test.beforeAll(ensureSampleCompany);
let mark = 0;
test.beforeEach(async () => { mark = await serverErrorMark(); });
test.afterEach(async () => { expect(await serverErrorsSince(mark), "the server threw no error while the demo was read").toEqual([]); });

test("demo reconciliation: the selection bar on one row at 1440 px, as mockup 04", async ({ page }, info) => {
  test.setTimeout(240_000);
  const size = info.project.name === "mobile" ? 390 : 1440;
  await page.goto("/control/sign-in");
  await page.getByTestId("demo-card").getByRole("link", { name: "Open demo" }).click();
  await expect(page).toHaveURL(/\/control\/merchant(\/overview)?$/);
  // B289: let the Overview finish streaming before leaving it, or Node logs "transformAlgorithm is not a function"
  await page.waitForLoadState("load");
  await page.goto("/control/merchant/reconciliation");
  const sug = page.getByTestId("suggested-matches");
  await expect(sug.getByTestId("wb-suggestion").first()).toBeVisible({ timeout: 60_000 });
  await page.waitForLoadState("load");
  const bar = page.getByTestId("selection-bar");
  const buttons = sug.getByTestId("wb-suggestion").getByRole("button");
  const n = Math.min(await buttons.count(), 3);
  expect(n).toBeGreaterThan(0);
  for (let i = 0; i < n; i++) {
    await buttons.nth(i).click();
    await expect(bar.getByTestId("difference")).toBeVisible();
    await expect(bar.getByRole("button", { name: "Clear" })).toBeVisible();
    const box = await bar.evaluate((b) => {
      const r = (el: Element | null) => el!.getBoundingClientRect();
      const first = r(b.firstElementChild), acts = r(b.lastElementChild), card = r(b);
      return { firstBottom: first.bottom, actsTop: acts.top, actsRight: acts.right, cardRight: card.right, scroll: b.scrollWidth - b.clientWidth };
    });
    expect(box.scroll, "nothing in the bar scrolls sideways").toBeLessThanOrEqual(0);
    expect(box.actsRight, "the actions stay inside the bar").toBeLessThanOrEqual(box.cardRight + 0.5);
    if (size === 1440) expect(box.actsTop, `suggestion ${i + 1}: Clear and the action on the pair's row, not below it`).toBeLessThan(box.firstBottom);
  }
  for (const theme of ["dark", "light"]) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await expectNoAxeViolations(page, `demo reconciliation selection bar, ${theme}`);
    await expectNoOverflow(page, `demo reconciliation selection bar, ${theme}`);
    if (dir) { await bar.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${dir}/${size}-demo-reconciliation-selection-${theme}.png` }); }
  }
});
