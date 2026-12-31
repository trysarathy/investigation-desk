import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow } from "../e2e-merchant/helpers";
import { ensureSampleCompany } from "./sample-company";
import { serverErrorsSince, serverErrorMark } from "./server-errors";

/*
 * B355 (mockup 06-wallets-dark: the table starts right under "All · Onchain · Custodian · Counterparty wallets"): in the
 * demo workspace (Deposit addresses), the table's search box and Columns sit at the right of the tabs row, not on a row
 * of their own ("Search wallets… · 262 rows · Columns") between the tabs and the table. The current tab's underline
 * still sits on the rule under the row, the search still narrows the table, and "Showing 1–50 of …" stays under it.
 * Phone: the tools go under the tabs, no page overflow. Both themes, axe clean. DEMO_SCREENSHOT_DIR=<dir> saves screenshots.
 */
const dir = process.env.DEMO_SCREENSHOT_DIR;
test.beforeAll(ensureSampleCompany);
let mark = 0;
test.beforeEach(async () => { mark = await serverErrorMark(); });
test.afterEach(async () => { expect(await serverErrorsSince(mark), "the server threw no error while the demo was read").toEqual([]); });

test("demo Wallets: search and Columns on the tabs row, the table right under it", async ({ page }, info) => {
  test.setTimeout(240_000);
  const size = info.project.name === "mobile" ? 390 : 1440;
  await page.goto("/control/sign-in");
  await page.getByTestId("demo-card").getByRole("link", { name: "Open demo" }).click();
  await expect(page).toHaveURL(/\/control\/merchant(\/overview)?$/);
  await page.waitForLoadState("load");
  await page.goto("/control/merchant/wallets?tab=deposit");
  const rows = page.getByTestId("wallet-row");
  await expect(rows.first()).toBeVisible();
  const row = page.getByTestId("wallet-tabs-row");
  const box = row.getByRole("searchbox", { name: "Search wallets" });
  await expect(box).toBeVisible();
  const cols = row.getByRole("button", { name: "Columns" });
  await expect(cols).toBeVisible();
  await page.waitForLoadState("load");
  const region = page.getByRole("region", { name: /table$/ });
  expect(await region.locator("[data-dt-tools]").count(), "no tools row of its own above the table").toBe(0);
  await expect(page.getByTestId("table-pager")).toContainText(/of \d/);
  const tabs = (await page.getByTestId("wallet-tabs").boundingBox())!;
  const sb = (await box.boundingBox())!;
  const header = (await page.getByRole("columnheader", { name: /^Address/ }).first().boundingBox())!;
  const rowBox = (await row.boundingBox())!;
  expect((await cols.boundingBox())!.height, "Columns stays one line, as tall as the search box").toBeLessThanOrEqual(sb.height + 1);
  if (size === 1440) {
    expect(sb.x, "the search box is right of the tabs").toBeGreaterThan(tabs.x + 400);
    expect(sb.y + sb.height, "the search box is on the tabs row").toBeLessThanOrEqual(rowBox.y + rowBox.height);
    const current = (await page.getByTestId("wallet-tab-deposit").boundingBox())!;
    expect(Math.abs(current.y + current.height - (rowBox.y + rowBox.height)), "the current tab's underline sits on the row's rule").toBeLessThanOrEqual(1.5);
  } else {
    expect(sb.y, "on a phone the search box is under the tabs").toBeGreaterThanOrEqual(tabs.y + tabs.height - 1);
  }
  expect(header.y - (rowBox.y + rowBox.height), "the table starts right under the tabs row").toBeLessThan(size === 1440 ? 24 : 80);
  // the search box still narrows the table
  const before = await rows.count();
  await box.fill("Basescan-none-matches-this");
  await expect(rows).toHaveCount(0);
  await box.fill("");
  await expect(rows).toHaveCount(before);
  for (const theme of ["dark", "light"]) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await expectNoAxeViolations(page, `demo wallets tools row, ${theme}`);
    await expectNoOverflow(page, `demo wallets tools row, ${theme}`);
    if (dir) await page.screenshot({ path: `${dir}/${size}-demo-wallets-tools-${theme}.png` });
  }
});
