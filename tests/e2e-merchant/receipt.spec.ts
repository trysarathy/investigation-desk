import { expect, test } from "@playwright/test";
import { ownerQuery, resetMerchantDatabase } from "./db";
import { expectNoAxeViolations, expectNoOverflow, settled, signIn, submitAndConfirm } from "./helpers";

/*
 * v4 P3: a customer pays the company's own wallet directly, with no payment provider. Payment Operations picks the
 * payment and the invoice, states the rate used and its source, and an Approver confirms. Fictional data only.
 * MERCHANT_SCREENSHOT_DIR=<dir> saves the PR screenshots.
 */
const dir = process.env.MERCHANT_SCREENSHOT_DIR;
const WALLET = "TFictionaLTreasuryNotARea111111111", TX = "fict_tron_tx_DIRECT-1";

test("a payment with no provider record is matched to an invoice by two people, at a stated rate", async ({ page, context }, info) => {
  test.setTimeout(150_000);
  const phone = info.project.name === "mobile", where = (x: string) => `${x} (${info.project.name})`;
  await resetMerchantDatabase();
  const [org] = await ownerQuery<{ id: string }>("select org_id as id from merchant_entities where id = 'ENT-SG-01' limit 1");
  await ownerQuery("insert into entity_wallets (org_id, entity_id, network, address, label) values ($1, 'ENT-SG-01', 'tron', $2, 'Fictional treasury')", [org.id, WALLET]);
  await ownerQuery("insert into invoices (org_id, order_id, entity_id, amount_minor, currency, status, issued_at) values ($1, 'INV-DIRECT-1', 'ENT-SG-01', 67000, 'SGD', 'open', '2026-11-08T02:00:00Z')", [org.id]);
  await ownerQuery(`insert into chain_transfers (org_id, network, tx_hash, log_index, token_contract, from_address, to_address, amount_base_units, decimals, block, block_time, confirmations, finalised, source, entity_id)
    select $1, 'tron', $2, 0, contract, 'T_FICTIONAL_DIRECT_CUSTOMER', $3, 500000000, decimals, 9400000, '2026-11-10T02:00:00Z', 30, true, 'seed_fictional', 'ENT-SG-01' from token_config where network = 'tron' and symbol = 'USDT' limit 1`, [org.id, TX, WALLET]);
  await signIn(page, "ops@straits-demo.example", info);
  const shot = async (name: string) => {
    if (!dir) return;
    for (const theme of ["dark", "light"] as const) {
      await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
      await expectNoAxeViolations(page, where(`${name}, ${theme}`));
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: `${dir}/${phone ? 390 : 1440}-${name}-${theme}.jpg`, type: "jpeg", quality: 80, fullPage: true });
    }
  };

  await test.step("the workbench says a rate is needed, and still opens the proposal", async () => {
    await page.goto("/control/merchant/reconciliation");
    await settled(page);
    const pay = page.getByRole("checkbox", { name: /^Pick payment 500\.00 USDT/ });
    // the list shows a window of its rows, so an older payment is found with the filter
    await expect(async () => { await page.getByLabel("Filter payments").fill("DIRECT"); await expect(page.getByTestId("wb-payment")).toHaveCount(1, { timeout: 1_000 }); }).toPass({ timeout: 20_000 });
    await pay.check({ timeout: 10_000 });
    await page.getByRole("checkbox", { name: "Pick invoice INV-DIRECT-1" }).check();
    await expect(page.getByTestId("selection-bar")).toContainText("No USDT/SGD rate is recorded for this payment");
    await expectNoAxeViolations(page, where("receipt picked"));
    await expectNoOverflow(page, where("receipt picked"));
    await shot("receipt-workbench");
    await page.getByTestId("propose-match").click();
  });

  await test.step("the maker states the rate and its source, saves and submits", async () => {
    await expect(page.getByRole("heading", { level: 1 })).toContainText("500.00 USDT");
    await expect(page.getByTestId("receipt-facts")).toContainText("Needs a rate");
    await expect(page.getByLabel("Invoice for row 1")).toHaveValue("INV-DIRECT-1");
    await expect(page.getByLabel("Amount for row 1")).toHaveValue("670.00");
    await page.getByLabel("SGD for 1 USDT").fill("1.34");
    await page.getByLabel("Where the rate is from").fill("Fictional exchange close, 10 Nov");
    await expectNoAxeViolations(page, where("receipt proposal"));
    await expectNoOverflow(page, where("receipt proposal"));
    await shot("receipt-proposal");
    await submitAndConfirm(page, () => page.getByRole("button", { name: "Save draft" }).click(), /Saved a draft allocating payment/);
    await expect(page.getByTestId("receipt-facts")).toContainText("SGD 670.00");
    await submitAndConfirm(page, () => page.getByRole("button", { name: "Submit draft for approval" }).click(), /Sent for approval/);
  });

  await test.step("the Approver sees the stated rate; approving it pays the invoice", async () => {
    await context.clearCookies();
    await signIn(page, "approver@straits-demo.example", info);
    await page.goto("/control/merchant/approvals");
    const card = page.getByTestId("allocation-request");
    await expect(card).toContainText("rate stated by the person who prepared this, source: Fictional exchange close, 10 Nov");
    await expect(card).toContainText("No provider record claims this transfer.");
    await expectNoAxeViolations(page, where("receipt approval"));
    await expectNoOverflow(page, where("receipt approval"));
    await shot("receipt-approval");
    const req = page.getByTestId("approval-request").first();
    await req.getByLabel("Reason for your decision").fill("The customer's email names this transfer.");
    await req.getByRole("button", { name: "Approve version 1" }).click();
    await expect(page.getByRole("status").filter({ hasText: /Approved allocation version 1/ }).first()).toBeVisible({ timeout: 30_000 });
    await page.goto("/control/merchant/invoices");
    await expect(page.getByRole("row").filter({ hasText: "INV-DIRECT-1" })).toContainText(/Paid/i);
  });

  await test.step("its journal entry is proposed, balanced and not posted", async () => {
    await page.goto("/control/merchant/journal");
    await settled(page);
    const row = page.getByRole("row").filter({ hasText: "Stablecoins in own wallet (clearing)" }).first();
    await expect(row).toContainText("670.00");
    await expect(row).toContainText("Proposed");
    await expectNoAxeViolations(page, where("receipt journal"));
    await expectNoOverflow(page, where("receipt journal"));
    await shot("receipt-journal");
  });
});
