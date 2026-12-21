import { expect, test } from "@playwright/test";
import { api, expectNoAxeViolations, expectNoOverflow, shot, signIn } from "./helpers";
import { resetMerchantDatabase } from "./db";

/* E2: the Admin exports the audit log for a date range, as CSV or JSON, with the hash-chain checks in the file.
   Fictional sample data. */

test("an Admin exports the audit log for a date range with its chain check", async ({ page }, info) => {
  test.setTimeout(180_000);
  await resetMerchantDatabase();
  await signIn(page, "admin@straits-demo.example", info);
  await page.goto("/control/merchant/admin");
  const form = page.getByTestId("audit-export");
  await expect(form.getByRole("button", { name: "Export audit log" })).toBeVisible();
  await expectNoAxeViolations(page, "admin with audit export");
  await expectNoOverflow(page, `admin (${info.project.name})`);
  await form.scrollIntoViewIfNeeded();
  await shot(page, info, "e2-audit-export", { locator: '[data-testid="audit-export"]' });

  const today = new Date().toISOString().slice(0, 10);
  const csv = await api(page, "GET", `/api/control/audit/export?from=2000-01-01&to=${today}&format=csv`);
  expect(csv.status()).toBe(200);
  expect(csv.headers()["content-disposition"]).toMatch(/clearline-audit-.*\.csv/);
  const text = await csv.text();
  expect(text).toContain("# Whole chain check (database): PASSED");
  expect(text).toContain("# Rows in this file: PASSED");
  const json = await api(page, "GET", `/api/control/audit/export?from=2000-01-01&to=${today}&format=json`);
  expect((await json.json()).chainCheck.ok).toBe(true);
  expect((await api(page, "GET", `/api/control/audit/export?from=${today}&to=2000-01-01&format=csv`)).status()).toBe(400);
});
