import { expect, test } from "@playwright/test";
import { ownerQuery, resetMerchantDatabase } from "./db";
import { USDT_TRON } from "../../src/lib/clearline/merchant/config";
import { api, download, expectNoAxeViolations, expectNoOverflow, settled, signIn, signOut } from "./helpers";

/* v4 M3b B162: a payment's "Invoices covered (approved)" table gives "Export CSV". One fictional provider payment of
   SGD 3,000.50 is split over three fictional invoices by Payment Operations and approved by a different Approver; Finance
   downloads the rows on screen; Payment Operations sees no button and is refused. axe in both themes, no horizontal
   scroll, at the project's width (desktop 1280, phone 390). */
const dir = process.env.MERCHANT_SCREENSHOT_DIR;
const PAY = "PP-E2E-SPLIT-1";

test("payment allocations: Finance exports the approved split, Operations cannot", async ({ page }, info) => {
  test.setTimeout(180_000);
  const phone = info.project.name === "mobile";
  await resetMerchantDatabase();
  const [org] = await ownerQuery<{ id: string }>("select id from organizations where slug = 'straits-demo-sg'");
  for (const [id, minor] of [["INV-E2E-S1", 100_000], ["INV-E2E-S2", 125_000], ["INV-E2E-S3", 75_050]] as const) {
    await ownerQuery("insert into invoices (org_id, order_id, entity_id, amount_minor, currency, status, issued_at) values ($1, $2, 'ENT-SG-01', $3, 'SGD', 'open', '2026-11-20T02:00:00Z')", [org.id, id, minor]);
  }
  await ownerQuery(`insert into merchant_quotes (org_id, quote_id, order_id, network, token_contract, deposit_address, quoted_base_units, rate, rate_source, rate_at, created_at, expires_at)
    values ($1, 'Q-E2E-SPLIT', 'INV-E2E-S1', 'tron', $2, 'TE2eSplitFictionalAddress1', '2222470350', '1.35', 'fictional', '2026-11-20T03:00:00Z', '2026-11-20T03:00:00Z', '2026-11-20T03:30:00Z')`, [org.id, USDT_TRON]);
  // the record as the provider file import stores it (merchant-store.ts), so every other screen reads it as usual
  const record = { providerPaymentId: PAY, ref: { quoteId: "Q-E2E-SPLIT" }, statusClaim: "paid", receivedBaseUnits: "2222470350", creditedMinor: "300050", executedRate: "1.35", note: "provider statuses are claims, not proof", fictional: true };
  await ownerQuery(`insert into provider_payment_records (org_id, provider_payment_id, quote_id, status_claim, received_base_units, credited_minor, credited_currency, executed_rate, record)
    values ($1, $2, 'Q-E2E-SPLIT', 'paid', '2222470350', 300050, 'SGD', '1.35', $3::jsonb)`, [org.id, PAY, JSON.stringify(record)]);

  await signIn(page, "ops@straits-demo.example", info);
  const allocations = [{ orderId: "INV-E2E-S1", amount: "1000.00" }, { orderId: "INV-E2E-S2", amount: "1250.00" }, { orderId: "INV-E2E-S3", amount: "750.50" }];
  expect((await api(page, "POST", `/api/control/merchant/allocations/${PAY}/draft`, { ruleId: "M4.split.sum", allocations })).status()).toBeLessThan(300);
  expect((await api(page, "POST", `/api/control/merchant/allocations/${PAY}/submit`, {})).status()).toBeLessThan(300);
  await signOut(page);
  await signIn(page, "approver@straits-demo.example", info);
  const list = await (await api(page, "GET", "/api/control/merchant/approvals")).json() as { requests: { id: string; subjectId: string; payloadSha256: string; status: string }[] };
  const req = list.requests.find((r) => r.subjectId === PAY && r.status === "pending")!;
  expect((await api(page, "POST", `/api/control/merchant/approvals/${req.id}/decision`, { decision: "approve", reason: "Remittance advice lists these invoices (fictional).", payloadSha256: req.payloadSha256 })).status()).toBeLessThan(300);
  await signOut(page);

  await signIn(page, "finance@straits-demo.example", info);
  await page.goto(`/control/merchant/allocations/${PAY}`);
  const table = page.getByTestId("covered-invoices");
  await expect(table.getByRole("row")).toHaveCount(4);
  const d = await download(page, () => page.getByTestId("export-payment-allocations-csv").click());
  expect(d.name).toMatch(/^clearline-payment-allocations-.*-PP-E2E-SPLIT-1\.csv$/);
  const lines = d.bytes.toString("utf8").trimEnd().split("\r\n");
  expect(lines[0]).toBe("payment,invoice,currency,amount,rule,approved_at_utc,approval_reason");
  expect(lines.slice(1).map((l) => l.split(",").slice(1, 4).join(",")).sort()).toEqual(["INV-E2E-S1,SGD,1000.00", "INV-E2E-S2,SGD,1250.00", "INV-E2E-S3,SGD,750.50"]);
  await settled(page);
  await expectNoOverflow(page, `payment allocations (${info.project.name})`);
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await expectNoAxeViolations(page, `payment allocations, ${theme} (${info.project.name})`);
    if (dir) { await page.locator("#covered").scrollIntoViewIfNeeded(); await page.screenshot({ path: `${dir}/${phone ? 390 : 1440}-payment-allocations-${theme}.jpg`, type: "jpeg", quality: 80 }); }
  }
  await signOut(page);
  await signIn(page, "ops@straits-demo.example", info);
  await page.goto(`/control/merchant/allocations/${PAY}`);
  await expect(page.getByTestId("covered-invoices")).toBeVisible();
  await expect(page.getByTestId("export-payment-allocations-csv")).toHaveCount(0);
  expect((await api(page, "GET", `/api/control/merchant/exports/payment-allocations?payment=${PAY}`)).status()).toBe(403);
});
