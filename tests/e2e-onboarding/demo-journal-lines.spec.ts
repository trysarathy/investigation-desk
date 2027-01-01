import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow } from "../e2e-merchant/helpers";
import { ensureSampleCompany } from "./sample-company";
import { serverErrorsSince, serverErrorMark } from "./server-errors";

/*
 * B367: the Journal's title counts entries ("362 entries") and its table shows one row per debit or credit line; the
 * count beside the search box said "859 rows", which read as if the two disagreed. It now says "lines", and a search
 * says "n of N lines". Dark and light at 1440 px, the phone at 390 px; axe and no sideways scroll.
 * DEMO_SCREENSHOT_DIR=<dir> saves screenshots.
 */
const dir = process.env.DEMO_SCREENSHOT_DIR;
test.beforeAll(ensureSampleCompany);
let mark = 0;
test.beforeEach(async () => { mark = await serverErrorMark(); });
test.afterEach(async () => { expect(await serverErrorsSince(mark), "the server threw no error while the demo was read").toEqual([]); });

test("demo Journal: the table counts lines, the title counts entries", async ({ page }, info) => {
  test.setTimeout(240_000);
  const phone = info.project.name === "mobile";
  await page.goto("/control/sign-in");
  await page.getByTestId("demo-card").getByRole("link", { name: "Open demo" }).click();
  await expect(page).toHaveURL(/\/control\/merchant(\/overview)?$/);
  await page.waitForLoadState("load");
  await page.goto("/control/merchant/journal");
  await expect(page.getByRole("heading", { level: 1, name: /^Journal/ })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("journal-count")).toHaveText(/^[\d,]+ entr(y|ies)$/);
  const count = page.getByText(/^[\d,]+ lines?$/);
  await expect(count).toBeVisible();
  await expect(page.getByText(/^[\d,]+ rows?$/)).toHaveCount(0);
  // a search keeps the word
  await page.getByRole("searchbox", { name: "Search the journal" }).fill("JP-");
  await expect(page.getByText(/^[\d,]+ of [\d,]+ lines$/)).toBeVisible();
  await page.getByRole("searchbox", { name: "Search the journal" }).fill("");
  for (const theme of ["dark", "light"]) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await expectNoAxeViolations(page, `demo journal lines, ${theme}`);
    await expectNoOverflow(page, `demo journal lines, ${theme}`);
    if (dir) await page.screenshot({ path: `${dir}/${phone ? 390 : 1440}-demo-journal-lines-${theme}.jpg`, type: "jpeg", quality: 80 });
  }
});
