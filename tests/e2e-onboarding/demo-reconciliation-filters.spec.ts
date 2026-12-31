import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow } from "../e2e-merchant/helpers";
import { ensureSampleCompany } from "./sample-company";
import { serverErrorsSince, serverErrorMark } from "./server-errors";

/*
 * B341 (mockup 04-reconciliation-dark: "Chain: Any ▾ · Counterparty ▾" and "Customer ▾ · Due ▾" as small bordered
 * pills; "INV-20481" plain monospace in the table's ink): the workbench filters are the Transactions filter pills
 * (B332), each as wide as the choice it shows, and an open invoice's number is the row's link in ink, underlined only on
 * hover or keyboard focus (B328's rule). Both themes, axe and no page overflow. DEMO_SCREENSHOT_DIR=<dir> saves screenshots.
 */
const dir = process.env.DEMO_SCREENSHOT_DIR;
test.beforeAll(ensureSampleCompany);
let mark = 0;
test.beforeEach(async () => { mark = await serverErrorMark(); });
test.afterEach(async () => { expect(await serverErrorsSince(mark), "the server threw no error while the demo was read").toEqual([]); });

test("demo reconciliation: filters as pills, invoice numbers in ink, as mockup 04", async ({ page }, info) => {
  test.setTimeout(240_000);
  const size = info.project.name === "mobile" ? 390 : 1440;
  await page.goto("/control/sign-in");
  await page.getByTestId("demo-card").getByRole("link", { name: "Open demo" }).click();
  await expect(page).toHaveURL(/\/control\/merchant(\/overview)?$/);
  // let Overview finish streaming first: leaving mid-stream makes the server log an aborted render, which afterEach counts
  await page.waitForLoadState("load");
  await page.goto("/control/merchant/reconciliation");
  await expect(page.getByTestId("workbench-count")).toBeVisible({ timeout: 60_000 });
  await page.waitForLoadState("load");
  for (const id of ["wb-chain", "wb-counterparty", "wb-customer", "wb-due"]) {
    const select = page.getByTestId(id);
    await expect(select, `${id} keeps its visible label`).toHaveAccessibleName(/^(Chain|Counterparty|Customer|Due)$/);
    const pill = await select.evaluate((el) => {
      const box = el.parentElement!, c = getComputedStyle(box);
      return { border: c.borderTopStyle, height: Math.round(box.getBoundingClientRect().height), width: Math.round(el.getBoundingClientRect().width) };
    });
    expect(pill.border, `${id} sits in a bordered pill`).toBe("solid");
    expect(pill.height, `${id} pill is 36 px tall, as the filter pills on Transactions`).toBe(36);
    expect(pill.width, `${id} is as wide as "Any", not a wide box`).toBeLessThan(120);
  }
  const link = page.getByTestId("wb-invoice").first().locator("a").first();
  const ink = await link.evaluate((el) => { const c = getComputedStyle(el); return { line: c.textDecorationLine, color: c.color, text: getComputedStyle(el.closest("td, th")!).color }; });
  expect(ink.line, "the invoice number is not underlined at rest").toBe("none");
  expect(ink.color, "the invoice number is in the table's ink").toBe(ink.text);
  for (const theme of ["dark", "light"]) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await expectNoAxeViolations(page, `demo reconciliation, ${theme}`);
    await expectNoOverflow(page, `demo reconciliation, ${theme}`);
    if (dir) await page.screenshot({ path: `${dir}/${size}-demo-reconciliation-${theme}.png` });
  }
});
