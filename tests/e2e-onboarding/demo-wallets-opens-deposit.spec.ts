import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow } from "../e2e-merchant/helpers";
import { ensureSampleCompany } from "./sample-company";
import { serverErrorsSince, serverErrorMark } from "./server-errors";

/*
 * B372 (mockup 06-wallets-dark: "Wallets 6" over a table of the wallets payments arrive on): the Kestrelbay sample
 * receives every payment on its payment provider's deposit addresses and lists no wallet of its own, so the demo used
 * to open on "Wallets 0" and an empty "Your wallets". It now opens on Deposit addresses, the title and the sidebar
 * count those addresses, and "Your wallets" is one click away with its own empty state. Dark and light at 1440 px,
 * the phone at 390 px; axe and no sideways scroll. DEMO_SCREENSHOT_DIR=<dir> saves screenshots.
 */
const dir = process.env.DEMO_SCREENSHOT_DIR;
test.beforeAll(ensureSampleCompany);
let mark = 0;
test.beforeEach(async () => { mark = await serverErrorMark(); });
test.afterEach(async () => { expect(await serverErrorsSince(mark), "the server threw no error while the demo was read").toEqual([]); });

test("demo Wallets: opens on the deposit addresses payments arrived on", async ({ page }, info) => {
  test.setTimeout(240_000);
  const phone = info.project.name === "mobile";
  await page.goto("/control/sign-in");
  await page.getByTestId("demo-card").getByRole("link", { name: "Open demo" }).click();
  await expect(page).toHaveURL(/\/control\/merchant(\/overview)?$/);
  await page.waitForLoadState("load");
  await page.goto("/control/merchant/wallets");
  await expect(page.getByTestId("wallet-tabs")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("wallet-tab-deposit")).toHaveAttribute("aria-current", "page");
  const deposits = (await page.getByTestId("wallet-tab-deposit").locator("span").textContent())!.trim();
  expect(Number(deposits.replace(/,/g, "")), "the sample's payments arrived on deposit addresses").toBeGreaterThan(0);
  await expect(page.getByTestId("wallets-count")).toHaveText(deposits);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`Wallets ${deposits} deposit addresses`);
  await expect(page.getByTestId("nav-count-wallets")).toHaveText(deposits);
  await expect(page.getByTestId("wallet-row").first()).toBeVisible();
  for (const theme of ["dark", "light"]) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await expectNoAxeViolations(page, `demo wallets, ${theme}`);
    await expectNoOverflow(page, `demo wallets, ${theme}`);
    if (dir) await page.screenshot({ path: `${dir}/${phone ? 390 : 1440}-demo-wallets-opens-deposit-${theme}.jpg`, type: "jpeg", quality: 80 });
  }
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  // "Your wallets" is still one click away, with its empty state and the link back
  await page.getByTestId("wallet-tab-listed").click();
  await expect(page.getByTestId("wallet-tab-listed")).toHaveAttribute("aria-current", "page");
  await expect(page.getByText("No wallet listed yet.")).toBeVisible();
  await expect(page.getByTestId("wallets-empty-deposit-link")).toContainText(deposits);
  await expectNoAxeViolations(page, "demo wallets, Your wallets");
  await expectNoOverflow(page, "demo wallets, Your wallets");
});
