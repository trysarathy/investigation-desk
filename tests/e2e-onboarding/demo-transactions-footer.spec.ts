import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow } from "../e2e-merchant/helpers";
import { ensureSampleCompany } from "./sample-company";
import { serverErrorsSince, serverErrorMark } from "./server-errors";

/*
 * B352 (mockup 02-transactions-dark: the table starts right under the filter row, and the footer reads "Showing 1–15
 * of 1,281 · amounts in token units · …"): in the demo workspace the "N of M payments. Age is measured from the latest
 * data …" line no longer sits between the filter row and the table; it is in the footer, under "Showing …", and still
 * announces the count (role status). Dark and light at 1440 px, the phone at 390 px; axe and no sideways scroll.
 * DEMO_SCREENSHOT_DIR=<dir> saves screenshots.
 */
const dir = process.env.DEMO_SCREENSHOT_DIR;
test.beforeAll(ensureSampleCompany);
let mark = 0;
test.beforeEach(async () => { mark = await serverErrorMark(); });
test.afterEach(async () => { expect(await serverErrorsSince(mark), "the server threw no error while the demo was read").toEqual([]); });

test("demo Transactions: the payment count is in the footer, as mockup 02", async ({ page }, info) => {
  test.setTimeout(240_000);
  const phone = info.project.name === "mobile";
  await page.goto("/control/sign-in");
  await page.getByTestId("demo-card").getByRole("link", { name: "Open demo" }).click();
  await expect(page).toHaveURL(/\/control\/merchant(\/overview)?$/);
  await page.waitForLoadState("load");
  await page.goto("/control/merchant/payments");
  await page.waitForLoadState("load");
  const footer = page.getByTestId("payments-footer");
  const count = page.getByTestId("payments-count");
  await expect(count).toHaveCount(1);
  await expect(footer.getByTestId("payments-count"), "the count is inside the footer").toHaveCount(1);
  await expect(count).toHaveAttribute("role", "status");
  await expect(count).toContainText(/^\d+ of \d+ payments/);
  await expect(count).toContainText("Age is measured from the latest data");
  // "Showing …" comes first, the count under it
  await count.scrollIntoViewIfNeeded();
  await expect(footer.getByTestId("payments-pager")).toBeVisible();
  await expect(count).toBeVisible();
  const pagerBox = await footer.getByTestId("payments-pager").boundingBox();
  const countBox = await count.boundingBox();
  expect(countBox!.y, "the count sits under \"Showing …\"").toBeGreaterThan(pagerBox!.y);
  // nothing between the filter row and the table: the table starts below the toolbar, the count below the table
  const tableBox = await page.locator("table").first().boundingBox();
  expect(countBox!.y, "the count is below the table").toBeGreaterThan(tableBox!.y + tableBox!.height - 1);
  for (const theme of ["dark", "light"]) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await expectNoAxeViolations(page, `demo transactions footer, ${theme}`);
    await expectNoOverflow(page, `demo transactions footer, ${theme}`);
    if (dir) await page.screenshot({ path: `${dir}/${phone ? 390 : 1440}-demo-transactions-footer-${theme}.jpg`, type: "jpeg", quality: 80, fullPage: true });
  }
  // a filter that finds nothing: no footer, and the count still says so above the empty message
  await page.goto("/control/merchant/payments?search=zzzz-no-such-payment");
  await page.waitForLoadState("load");
  await expect(page.getByTestId("payments-footer")).toHaveCount(0);
  await expect(page.getByTestId("payments-count")).toContainText(/^0 of \d+ payments/);
  await expect(page.getByText("No payment matches these filters.")).toBeVisible();
});
