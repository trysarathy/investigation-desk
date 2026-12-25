import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { api, expectNoAxeViolations, expectNoOverflow, signIn, signOut } from "./helpers";
import { resetMerchantDatabase } from "./db";
import { MERCHANT_E2E } from "./env";
import { enrolFictionalTotp } from "../support/totp";

/* B152: the Auditor downloads "Payments in the period" as CSV from its Audit page. A fresh fictional Auditor per project
   (desktop, mobile) with a November grant; the file holds exactly the rows the table lists, header first. Axe 0 and no
   horizontal scroll at the project's width, in the default (dark) theme. */
test("an Auditor exports the payments of its period", async ({ page }, info) => {
  test.setTimeout(300_000);
  // the Auditor's period lists payments only once they are reconciled (as in tests/control/auditor.test.ts): a fresh
  // seed, then Payment Operations reconciles the Straits entities through the API the Runs page uses
  await resetMerchantDatabase();
  await signIn(page, "ops@straits-demo.example", info);
  for (const e of ["ENT-SG-01", "ENT-SG-02", "ENT-US-02"]) expect((await api(page, "POST", "/api/control/merchant/reconcile", { entityId: e })).status()).toBe(200);
  await signOut(page);
  const email = `auditor.csv.${info.project.name}@audit-firm.example`;
  const r = spawnSync("npx", ["tsx", "--conditions=react-server", "tests/e2e-merchant/auditor-grant-cli.ts", email], {
    env: { ...process.env, DATABASE_URL: MERCHANT_E2E.ownerUrl, CLEARLINE_SEED_PASSWORD: MERCHANT_E2E.password }, encoding: "utf8" });
  expect(r.status, r.stderr).toBe(0);

  // the app requires a second factor for an Auditor (MFA_REQUIRED_ROLES); give this fictional one the suite's test authenticator
  expect(await enrolFictionalTotp(MERCHANT_E2E.ownerUrl, MERCHANT_E2E.authSecret, { emails: [email], roles: ["auditor"] })).toBe(1);
  await signIn(page, email, info, /\/control\/merchant(\/[a-z-]+)?$/);
  // the Auditor's landing can still be navigating (its own redirect) when signIn returns; a goto racing it is aborted
  // (net::ERR_ABORTED, 1 in ~6 runs), so let the landing settle and retry only that abort
  await page.waitForLoadState("load");
  await expect(async () => { await page.goto("/control/merchant/audit"); }).toPass({ timeout: 30_000 });
  const table = page.getByRole("region", { name: "Payments in the period" });
  await expect(table.locator("tbody tr").first()).toBeVisible();
  const rows = await table.locator("tbody tr").count();
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-audit-payments-csv").click()]);
  expect(dl.suggestedFilename()).toMatch(/^clearline-audit-payments-.+\.csv$/);
  const lines = (await readFile((await dl.path())!, "utf8")).trimEnd().split("\r\n");
  expect(lines[0]).toBe("payment,entity,months_in_period,decision,bank_evidence,settled");
  // B193: the table pages at 50 and keeps the CSV's order until sorted; the payment is the row header (th)
  expect(rows).toBe(Math.min(50, lines.length - 1));
  expect(lines.slice(1, rows + 1).map((l) => l.split(",")[0])).toEqual(await table.locator("tbody tr > :first-child").allTextContents());
  // the filter narrows the list to the one payment typed
  const first = lines[1].split(",")[0];
  await page.getByLabel("Filter payments").fill(first);
  await expect(table.locator("tbody tr")).toHaveCount(1);
  await page.getByLabel("Filter payments").fill("");
  await expectNoAxeViolations(page, "audit page with Export CSV");
  await expectNoOverflow(page, "audit page with Export CSV");
  if (process.env.MERCHANT_SCREENSHOT_DIR) await page.locator("main").screenshot({ path: `${process.env.MERCHANT_SCREENSHOT_DIR}/${info.project.name === "mobile" ? 390 : 1440}-audit-export.jpg`, type: "jpeg", quality: 80 });
});
