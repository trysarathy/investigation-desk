import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow } from "../e2e-merchant/helpers";
import { ensureSampleCompany } from "./sample-company";
import { serverErrorsSince, serverErrorMark } from "./server-errors";

/*
 * B342 (mockup 04-reconciliation-dark: the selection bar's note is two short lines, "… Creates a balanced journal draft."):
 * in the demo workspace a suggestion fills the bar and its note on screen keeps the amounts that decide the match, while
 * a journal draft's line amounts move to the note's title and the text a screen reader reads. Desktop 1440 px: the note is
 * at most three lines. Both themes: axe clean, no sideways scroll. DEMO_SCREENSHOT_DIR=<dir> saves screenshots.
 */
const dir = process.env.DEMO_SCREENSHOT_DIR;
test.beforeAll(ensureSampleCompany);
let mark = 0;
test.beforeEach(async () => { mark = await serverErrorMark(); });
test.afterEach(async () => { expect(await serverErrorsSince(mark), "the server threw no error while the demo was read").toEqual([]); });

test("demo Reconciliation: the selection note is short on screen and whole for a screen reader", async ({ page }, info) => {
  test.setTimeout(240_000);
  const size = info.project.name === "mobile" ? 390 : 1440;
  await page.goto("/control/sign-in");
  await page.getByTestId("demo-card").getByRole("link", { name: "Open demo" }).click();
  await expect(page).toHaveURL(/\/control\/merchant(\/overview)?$/);
  await page.waitForLoadState("load");
  await page.goto("/control/merchant/reconciliation");
  const sug = page.getByTestId("wb-suggestion").first();
  await expect(sug).toBeVisible();
  await expect(async () => { await sug.getByRole("button", { name: /^(Compare|Review) the payment with/ }).click(); await expect(page.getByTestId("difference")).toBeVisible({ timeout: 1_000 }); }).toPass();
  const note = page.getByTestId("selection-note");
  // every suggestion on the first screen: the note on screen never lists the journal's line amounts ("… to the wallet");
  // when there is a journal draft the whole sentence is the title and what a screen reader reads; the last one with a
  // journal draft stays selected for the screenshots
  const buttons = page.getByTestId("wb-suggestion").getByRole("button", { name: /^(Compare|Review) the payment with/ });
  const n = Math.min(await buttons.count(), 21);
  let withJournal = -1;
  for (let i = 0; i < n; i++) {
    await buttons.nth(i).click();
    await expect(note).toContainText("Nothing changes until a second person approves.");
    const shown = await note.evaluate((el) => (el.querySelector("[aria-hidden='true']") ?? el).textContent ?? "");
    expect(shown, `suggestion ${i + 1}`).not.toMatch(/to the wallet/);
    const title = await note.getAttribute("title");
    if (title) {
      expect(title).toMatch(/Creates a balanced journal draft: /);
      expect(shown).toMatch(/Creates a balanced journal draft\. /);
      await expect(note.locator(".sr-only")).toContainText(title);
      withJournal = i;
    }
  }
  if (withJournal >= 0) await buttons.nth(withJournal).click();
  for (const theme of ["dark", "light"]) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    if (size === 1440) {
      const lines = await note.evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)));
      expect(lines, `the note (${theme}) is at most three lines at 1440 px`).toBeLessThanOrEqual(3);
    }
    await expectNoAxeViolations(page, `demo reconciliation note, ${theme}`);
    await expectNoOverflow(page, `demo reconciliation note, ${theme}`);
    if (dir) { await page.getByTestId("selection-bar").scrollIntoViewIfNeeded(); await page.screenshot({ path: `${dir}/${size}-demo-reconciliation-note-${theme}.png` }); }
  }
});
