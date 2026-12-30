import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow } from "../e2e-merchant/helpers";
import { ensureSampleCompany } from "./sample-company";
import { serverErrorsSince, serverErrorMark } from "./server-errors";

/*
 * B330 (mockup 06-wallets-dark: "TXc2rB9…1mNa ⧉ Tronscan ↗"): in the demo workspace (Deposit addresses), each address names its
 * explorer in words ("Basescan ↗", "Tronscan ↗") after the copy button, and the Wallets table still fits the desktop
 * card with every column whole in both themes. Phone: no page overflow. DEMO_SCREENSHOT_DIR=<dir> saves screenshots.
 */
const dir = process.env.DEMO_SCREENSHOT_DIR;
test.beforeAll(ensureSampleCompany);
let mark = 0;
test.beforeEach(async () => { mark = await serverErrorMark(); });
test.afterEach(async () => { expect(await serverErrorsSince(mark), "the server threw no error while the demo was read").toEqual([]); });

test("demo Wallets: each address names its explorer and the table fits", async ({ page }, info) => {
  test.setTimeout(240_000);
  const size = info.project.name === "mobile" ? 390 : 1440;
  await page.goto("/control/sign-in");
  await page.getByTestId("demo-card").getByRole("link", { name: "Open demo" }).click();
  await expect(page).toHaveURL(/\/control\/merchant(\/overview)?$/);
  await page.waitForLoadState("load");
  // the demo lists no wallet of its own; its deposit addresses use the same Address cell (staticRow)
  await page.goto("/control/merchant/wallets?tab=deposit");
  const rows = page.getByTestId("wallet-row");
  await expect(rows.first()).toBeVisible();
  await page.waitForLoadState("load");
  const links = page.getByTestId("wallet-explorer");
  expect(await links.count(), "every address on a known network names its explorer").toBeGreaterThan(0);
  const first = links.first();
  await expect(first).toHaveText(/^(Basescan|Tronscan|Etherscan|PolygonScan|Arbiscan|Solana Explorer)\b.*↗$/);
  await expect(first).toHaveAttribute("target", "_blank");
  const value = await page.getByTestId("wallet-address").first().getAttribute("data-value");
  expect(await first.getAttribute("href")).toContain(value!);
  const header = page.getByRole("columnheader", { name: /^Address/ }).first();
  const box = header.locator("xpath=ancestor::div[contains(@class,'scroller')][1]");
  for (const theme of ["dark", "light"]) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    // let the theme's colour transitions finish before axe reads the colours (a half-way button colour is not the page's)
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    if (size === 1440) {
      expect(await box.evaluate((el) => el.scrollWidth - el.clientWidth), `wallets (${theme}) needs no sideways scroll at 1440 px`).toBeLessThanOrEqual(0);
      const lb = await first.boundingBox();
      expect(lb!.height, `the explorer's name stays on one line (${theme})`).toBeLessThan(24);
    }
    await expectNoAxeViolations(page, `demo wallets, ${theme}`);
    await expectNoOverflow(page, `demo wallets, ${theme}`);
    if (dir) await page.screenshot({ path: `${dir}/${size}-demo-wallets-${theme}.jpg`, type: "jpeg", quality: 80, fullPage: true });
  }
});
