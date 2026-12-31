import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow } from "../e2e-merchant/helpers";
import { ensureSampleCompany } from "./sample-company";
import { serverErrorsSince, serverErrorMark } from "./server-errors";

/*
 * B358 (mockup 06-wallets-dark: "Setup / Wallets", "Wallets 6" with Import CSV and "+ Add wallet" on the title row, then
 * the tabs "All · Onchain · Custodian · Counterparty wallets" straight away): in the demo workspace the read-only note
 * ("An Admin with access to every entity adds or removes wallets.") no longer takes a line of its own between the title
 * and the tabs; it sits on the title row, where "+ Add wallet" sits for someone who may add. Dark and light at 1440 px,
 * the phone at 390 px; axe and no sideways scroll. DEMO_SCREENSHOT_DIR=<dir> saves screenshots.
 */
const dir = process.env.DEMO_SCREENSHOT_DIR;
test.beforeAll(ensureSampleCompany);
let mark = 0;
test.beforeEach(async () => { mark = await serverErrorMark(); });
test.afterEach(async () => { expect(await serverErrorsSince(mark), "the server threw no error while the demo was read").toEqual([]); });

test("demo Wallets: the tabs right under the title row, as mockup 06", async ({ page }, info) => {
  test.setTimeout(240_000);
  const phone = info.project.name === "mobile";
  await page.goto("/control/sign-in");
  await page.getByTestId("demo-card").getByRole("link", { name: "Open demo" }).click();
  await expect(page).toHaveURL(/\/control\/merchant(\/overview)?$/);
  await page.waitForLoadState("load");
  await page.goto("/control/merchant/wallets");
  await expect(page.getByTestId("wallet-tabs")).toBeVisible({ timeout: 60_000 });
  const note = page.getByTestId("wallets-admin-note");
  // the note is still shown, so a reader still learns why there is no "+ Add wallet"
  await expect(note).toBeVisible();
  await expect(note).toContainText("adds or removes wallets");
  // it is inside the title row, not between the title row and the tabs
  const placed = await page.evaluate(() => {
    const p = document.querySelector('[data-testid="wallets-admin-note"]')!;
    const h1 = document.querySelector("h1")!;
    const tabs = document.querySelector('[data-testid="wallet-tabs"]')!;
    const row = h1.parentElement!;
    const between = [...document.querySelectorAll("p")].filter((x) => {
      const r = x.getBoundingClientRect();
      // the sidebar is not between them (on a phone it is a closed drawer off the screen, B359)
      return r.height > 1 && !row.contains(x) && !x.closest("#cl-sidebar") && r.top >= row.getBoundingClientRect().bottom - 1 && r.bottom <= tabs.getBoundingClientRect().top + 1;
    }).map((x) => x.textContent);
    return { inRow: row.contains(p), between };
  });
  expect(placed.inRow, "the note sits on the title row").toBe(true);
  expect(placed.between, "no paragraph between the title row and the tabs").toEqual([]);
  if (!phone) {
    // at 1440 px the note is on the same line as the title
    const [h, n] = [await page.locator("h1").boundingBox(), await note.boundingBox()];
    expect(n!.y, "on the title's line").toBeLessThan(h!.y + h!.height);
  }
  for (const theme of ["dark", "light"]) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await expectNoAxeViolations(page, `demo wallets head, ${theme}`);
    await expectNoOverflow(page, `demo wallets head, ${theme}`);
    if (dir) await page.screenshot({ path: `${dir}/${phone ? 390 : 1440}-demo-wallets-head-${theme}.jpg`, type: "jpeg", quality: 80 });
  }
});
