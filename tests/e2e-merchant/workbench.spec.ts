import { expect, test } from "@playwright/test";
import { resetMerchantDatabase } from "./db";
import { expectNoAxeViolations, expectNoOverflow, nav, settled, signIn, submitAndConfirm } from "./helpers";

/*
 * v4 M3b (mockup 04-reconciliation-dark): the Reconciliation workbench. Unmatched payments beside open invoices, the
 * selection bar, the suggested matches, and the hand-over to the two-person proposal. Fictional data only.
 * MERCHANT_SCREENSHOT_DIR=<dir> saves the PR screenshots.
 */
const dir = process.env.MERCHANT_SCREENSHOT_DIR;

test("Reconciliation workbench: pick a payment and an invoice, see the difference, hand it to the proposal", async ({ page, context }, info) => {
  test.setTimeout(150_000);
  const phone = info.project.name === "mobile", where = (x: string) => `${x} (${info.project.name})`;
  await resetMerchantDatabase();
  await signIn(page, "ops@straits-demo.example", info);
  for (const e of ["ENT-SG-01", "ENT-SG-02"]) {
    await page.goto("/control/merchant/runs");
    await settled(page);
    const run = page.getByRole("button", { name: `Run reconciliation for ${e}` });
    if (await run.count()) await submitAndConfirm(page, () => run.click(), /Reconciled \d+ payments/);
  }
  await nav(page, "Reconciliation");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Reconciliation workbench");
  await expect(page.getByTestId("workbench-count")).toHaveText(/^\d+ unmatched payments? · \d+ open invoices?$/);
  await expect(page.getByTestId("wb-payment").first()).toBeVisible();
  await expect(page.getByTestId("wb-invoice").first()).toBeVisible();
  await expect(page.getByTestId("selection-bar")).toContainText("Pick a payment and one or more invoices");
  // mockup 04: the tolerance and the suggestion count beside the title
  await expect(page.getByTestId("workbench-tolerance")).toHaveText(/^Tolerance: (±[\d,]+\.\d\d [A-Z]{3} or [\d.]+%(, whichever is smaller)?|set per entity)$/);
  await expect(page.getByTestId("workbench-tolerance")).toHaveAttribute("href", "/control/merchant/settings?tab=rules#policy");
  const sugCount = Number((await page.getByTestId("workbench-suggestions").innerText()).match(/\((\d+)\)/)![1]);
  await expect(page.getByTestId("wb-suggestion")).toHaveCount(sugCount);
  // B210 (mockup 04 "deterministic rules first, then tolerance rules"): the header says the order the list is in
  await expect(page.getByTestId("wb-suggestion-order")).toHaveText("exact references first, then amounts within your tolerance, then the rest to review");
  // B249: "Export CSV" only for a role that may export (Payment Operations may not)
  await expect(page.getByTestId("export-reconciliation-csv")).toHaveCount(0);
  await expectNoAxeViolations(page, where("workbench"));
  await expectNoOverflow(page, where("workbench"));

  await test.step("a suggestion fills the selection bar with both sides and the difference", async () => {
    const sug = page.getByTestId("wb-suggestion").first();
    await expect(sug).toContainText(/High|Medium|Too close to call/);
    await expect(sug).not.toContainText(/0\.\d\d$/); // a band, never an uncalibrated score
    await expect(async () => { await sug.getByRole("button", { name: /^(Compare|Review) the payment with/ }).click(); await expect(page.getByTestId("difference")).toBeVisible({ timeout: 1_000 }); }).toPass();
    await expect(page.getByTestId("selection-bar")).toContainText("Nothing changes until a second person approves.");
    // B209 (mockup 04): what the approved match does with the difference, and never a write-off a match does not record
    await expect(page.getByTestId("selection-bar").getByRole("status")).toHaveText(/^(The amounts are equal\.|Short [A-Z]{3} [\d,]+\.\d\d, within your tolerance of [A-Z]{3} [\d,]+\.\d\d: the invoice counts as paid\.|Over [A-Z]{3} [\d,]+\.\d\d, within your tolerance of .* is owed to the customer\.|Outside your tolerance .*)/);
    await expect(page.getByTestId("selection-bar")).not.toContainText(/write-off/i);
    // B212 (mockup 04): one invoice reads "INV-… · 2,500.00 USD" in the bar
    await expect(page.getByTestId("selected-invoice")).toHaveText(/^\S+ · \D*[\d,]+\.\d\d\D*$/);
    await expect(page.getByTestId("unmatched-payments").getByRole("checkbox", { checked: true })).toHaveCount(1);
    await expect(page.getByTestId("open-invoices").getByRole("checkbox", { checked: true })).toHaveCount(1);
    // from the top, as the first check: after the click the page may stop with an invoice row half under the sticky top
    // bar, and axe's target-size rule then counts that row's "Suggested" button as obscured wherever the layout leaves it
    await page.evaluate(() => window.scrollTo(0, 0));
    await expectNoAxeViolations(page, where("workbench, selected"));
    await expectNoOverflow(page, where("workbench, selected"));
  });
  await test.step("no Due, Customer or Counterparty filter when it could not narrow the list (B207)", async () => {
    // this seed's invoices name no customer or due date and no sender has paid before; the public demo exercises the filters
    for (const id of ["wb-due", "wb-customer", "wb-counterparty"]) await expect(page.getByTestId(id)).toHaveCount(0);
  });
  if (dir) for (const theme of ["dark", "light"] as const) {
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)))); // colour transitions done, so axe reads the final colours
    await expectNoAxeViolations(page, where(`workbench, ${theme}`));
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: `${dir}/${phone ? 390 : 1440}-workbench-${theme}.jpg`, type: "jpeg", quality: 80, fullPage: true });
  }

  await test.step("Propose match opens the allocation editor with the pick; nothing is saved yet", async () => {
    const invoice = (await page.getByTestId("open-invoices").getByRole("row").filter({ has: page.getByRole("checkbox", { checked: true }) }).getByRole("link").innerText()).trim();
    await page.getByTestId("propose-match").click({ timeout: 15_000 });
    await expect(page.getByTestId("picked-note")).toBeVisible();
    await expect(page.getByLabel("Invoice for row 1")).toHaveValue(invoice);
    await expect(page.getByText("No approved allocation yet.")).toBeVisible();
    await expectNoOverflow(page, where("allocation from the workbench")); // the editor used to be wider than a phone
    await submitAndConfirm(page, () => page.getByRole("button", { name: "Save draft" }).click({ timeout: 15_000 }), /Saved a draft allocating payment/);
    await expectNoAxeViolations(page, where("allocation from the workbench"));
    await page.goto("/control/merchant/reconciliation");
    await expect(page.getByTestId("propose-match")).toHaveCount(0); // the pick is gone; the drafted payment is no longer suggested
  });

  await test.step("an Approver, who decides proposals, can compare but not propose", async () => {
    await context.clearCookies();
    await signIn(page, "approver@straits-demo.example", info);
    await page.goto("/control/merchant/reconciliation");
    await expect(page.getByTestId("wb-payment").first()).toBeVisible();
    await expect(page.getByTestId("propose-match")).toHaveCount(0);
  });
});

test("Reconciliation workbench: Finance exports the lists as one CSV (B249)", async ({ page }, info) => {
  test.setTimeout(90_000);
  await resetMerchantDatabase();
  await signIn(page, "finance@straits-demo.example", info);
  await page.goto("/control/merchant/reconciliation");
  await settled(page);
  const link = page.getByTestId("export-reconciliation-csv");
  await expect(link).toHaveText("Export CSV");
  const [download] = await Promise.all([page.waitForEvent("download"), link.click()]);
  expect(download.suggestedFilename()).toMatch(/^clearline-reconciliation-.+\.csv$/);
  const body = await (await import("node:fs/promises")).readFile((await download.path())!, "utf8");
  expect(body.split("\r\n")[0]).toBe("list,entity,network,tx_hash,invoice,date,from_or_customer,token_amount,token,final,value,currency,open_amount,due_on,exception_id,proposal,suggested_invoice,suggestion_type,suggestion_rule,confidence,difference,reason");
  await expectNoAxeViolations(page, `workbench export (${info.project.name})`);
  await expectNoOverflow(page, `workbench export (${info.project.name})`);
  if (dir) for (const theme of ["dark", "light"] as const) {
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    await expectNoAxeViolations(page, `workbench export, ${theme} (${info.project.name})`);
    await page.screenshot({ path: `${dir}/${info.project.name === "mobile" ? 390 : 1440}-workbench-export-${theme}.jpg`, type: "jpeg", quality: 80 });
  }
});
