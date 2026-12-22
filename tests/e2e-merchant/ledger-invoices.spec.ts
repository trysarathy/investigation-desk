import { expect, test } from "@playwright/test";
import { ownerQuery, resetMerchantDatabase } from "./db";
import { expectNoAxeViolations, expectNoOverflow, settled, signIn, submitAndConfirm } from "./helpers";

/*
 * v4 P3 (B101): open invoices read from the accounting system join matching with one button on Invoices, never by
 * themselves. Fictional data. MERCHANT_SCREENSHOT_DIR=<dir> saves the PR screenshots.
 */
const dir = process.env.MERCHANT_SCREENSHOT_DIR;

test("invoices from the accounting system are added to matching by a person", async ({ page }, info) => {
  test.setTimeout(150_000);
  const phone = info.project.name === "mobile";
  await resetMerchantDatabase();
  // test-only: the stored result of an imported file (tests/control/ledger-import.test.ts runs the real import)
  const [e] = await ownerQuery<{ org: string; by: string }>("select e.org_id as org, m.user_id as by from merchant_entities e join organization_memberships m on m.org_id = e.org_id and m.role = 'finance' where e.id = 'ENT-SG-01' limit 1");
  const tables = ["uploads", "ledger_invoices"];
  for (const t of tables) await ownerQuery(`alter table ${t} disable trigger user`);
  const [u] = await ownerQuery<{ id: string }>(`insert into uploads (org_id, entity_id, file_type, file_format, original_name, byte_size, content_sha256, encrypted, status, uploaded_by, delete_after)
    values ($1, 'ENT-SG-01', 'ledger_invoices', 'csv', 'Fictional ledger invoices.csv', 100, repeat('a', 64), true, 'normalised', $2, now() + interval '90 days') returning id`, [e.org, e.by]);
  for (const [i, [no, total, due, status]] of ([["XERO-7001", 125000, 125000, "open"], ["XERO-7002", 48050, 48050, "open"], ["XERO-7003", 30000, 10000, "open"], ["XERO-7004", 9900, 0, "paid"]] as const).entries()) {
    await ownerQuery(`insert into ledger_invoices (org_id, entity_id, invoice_number, currency, total_minor, amount_due_minor, amount_paid_minor, status, issued_on, due_on, contact, upload_id, source_row, uploaded_by)
      values ($1, 'ENT-SG-01', $2, 'SGD', $3, $4, $5, $6, '2026-11-20', '2026-12-04', $10, $7, $8, $9)`, [e.org, no, total, due, total - due, status, u.id, i + 2, e.by, `Customer ${i + 1} Co (fictional)`]);
  }
  for (const t of tables) await ownerQuery(`alter table ${t} enable trigger user`);

  await signIn(page, "ops@straits-demo.example", info);
  await page.goto("/control/merchant/invoices");
  await settled(page);
  const panel = page.getByTestId("ledger-invoices"), row = page.getByTestId("invoice-row").filter({ hasText: "XERO-7001" });
  await expect(panel).toContainText("2 open invoices from your accounting system are not matched to payments yet");
  await expect(panel).toContainText("1 already part paid");
  await expect(row).toHaveCount(0);
  await expectNoOverflow(page, `ledger invoices (${info.project.name})`);
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await expectNoAxeViolations(page, `ledger invoices, ${theme} (${info.project.name})`);
    if (dir) await page.screenshot({ path: `${dir}/${phone ? 390 : 1440}-ledger-invoices-${theme}.jpg`, type: "jpeg", quality: 80 });
  }
  await submitAndConfirm(page, () => page.getByRole("button", { name: "Add 2 invoices to matching" }).click(), /Added 2 invoice/);
  await expect(panel).toHaveCount(0);
  await expect(row).toContainText("1,250.00");
  // B127: the accounting system's customer and due date, and how late it is on the entity's calendar
  await expect(row).toContainText("Customer 1 Co (fictional)");
  await expect(row.getByTestId("invoice-due")).toContainText(/2026-12-04\s*\d+ d overdue/);
  await expectNoOverflow(page, `invoices with due dates (${info.project.name})`);
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await expectNoAxeViolations(page, `invoices with due dates, ${theme} (${info.project.name})`);
    if (dir) await page.screenshot({ path: `${dir}/${phone ? 390 : 1440}-invoices-due-${theme}.jpg`, type: "jpeg", quality: 80 });
  }
});
