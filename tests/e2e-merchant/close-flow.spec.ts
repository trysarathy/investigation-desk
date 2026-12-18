import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { resetMerchantDatabase } from "./db";
import { api, download, expectNoAxeViolations, expectNoOverflow, nav, signIn, signOut, submitAndConfirm } from "./helpers";

/*
 * Step 12/12: the whole close, end to end, on the v3 screens, on the real stack (Better Auth sign-in, PostgreSQL with
 * forced RLS, recorded chain data, two-person approval bound to a hash). Sign-up itself is covered by
 * tests/e2e-onboarding/self-signup.spec.ts; this spec starts from a signed-in company with seeded, fictional data:
 *   reconcile → Close cockpit ("Can I close?") → exceptions by type → the inbox filtered to that type → the exception
 *   → the payment with its explanation → propose a fix → a second person approves the exact hash → certificate PDF →
 *   signed month-end pack → CSV export.
 * Every screen is checked for axe violations and horizontal overflow on the project's viewport (desktop 1440, iPhone 13
 * at 390) and, on desktop, again at 1280 px. Test mode · illustrative data only.
 */
const ENTITY = "ENT-SG-01";
const MONTH = "2026-11";
const EXCEPTION = "EX-BK-24823";

async function screen(page: Page, info: TestInfo, where: string) {
  const label = `${where} (${info.project.name})`;
  await expectNoAxeViolations(page, label);
  await expectNoOverflow(page, label);
  if (info.project.name === "desktop") {
    const before = page.viewportSize()!;
    await page.setViewportSize({ width: 1280, height: 800 });
    await expectNoOverflow(page, `${where} (1280 px)`);
    await page.setViewportSize(before);
  }
}

test("Step 12: reconcile → Close cockpit → exception by type → payment explained → approved fix → certificate → signed pack → export", async ({ page }, info) => {
  test.setTimeout(360_000);
  await resetMerchantDatabase();

  await test.step("sign in and read the month (reconcile)", async () => {
    await signIn(page, "ops@straits-demo.example", info);
    await submitAndConfirm(page, () => page.getByRole("button", { name: `Run reconciliation for ${ENTITY}` }).click(), /Reconciled 4 payments/);
  });

  await test.step("Close cockpit: can I close the month, with exceptions by type", async () => {
    await page.goto(`/control/merchant/month-end?entity=${ENTITY}&month=${MONTH}`);
    const cockpit = page.getByTestId("close-cockpit");
    await expect(cockpit.getByRole("heading", { name: `Can I close ${MONTH}?` })).toBeVisible();
    await expect(page.getByTestId("auto-match-rate")).not.toBeEmpty();
    await expect(page.getByTestId("exceptions-by-type")).toBeVisible();
    // payment operations cannot export: the certificate is offered to Finance, an Approver or an Admin (checked below)
    await expect(page.getByTestId("generate-certificate")).toHaveCount(0);
    await screen(page, info, "close cockpit");
  });

  await test.step("a type row opens the inbox filtered to that entity and type", async () => {
    const typeLink = page.getByTestId("exceptions-by-type").getByRole("rowheader").getByRole("link").first();
    await typeLink.click();
    await expect(page).toHaveURL(new RegExp(`/control/merchant/exceptions\\?entity=${ENTITY}&type=`));
    await expect(page.getByTestId("type-filter")).toBeVisible();
    await screen(page, info, "exceptions inbox by type");
  });

  await test.step("the exception and its payment, with the explanation of how it was decided", async () => {
    await page.goto(`/control/merchant/exceptions/${EXCEPTION}`);
    await expect(page.getByTestId("exception-reason")).toContainText("1,760.00 USDT of 2,000.00 USDT");
    await screen(page, info, "exception");
    await page.goto("/control/merchant/payments/BK-24823");
    await expect(page.getByTestId("deciding-step")).toBeVisible();
    await expect(page.getByTestId("part-chain")).toBeVisible();
    await screen(page, info, "payment detail");
  });

  let hash = "";
  await test.step("propose a fix with evidence; the preparer cannot approve it", async () => {
    await page.goto(`/control/merchant/exceptions/${EXCEPTION}`);
    const attach = page.locator("div").filter({ has: page.getByRole("heading", { name: "Attach evidence", level: 3 }) }).last();
    await attach.getByLabel("Evidence description").fill("Customer paid the SGD 324.00 balance through balance link BL-24823 (fictional).");
    await attach.getByLabel("Reference (optional)").fill("BL-24823");
    await submitAndConfirm(page, () => attach.getByRole("button", { name: "Attach evidence" }).click(), /the evidence is attached/);
    await page.getByLabel("Proposed resolution", { exact: true }).fill("Balance received through link BL-24823; the order is fully paid.");
    await submitAndConfirm(page, () => page.getByRole("button", { name: "Propose resolution for approval" }).click(), /Sent for approval: version 1/);
    const list = await (await api(page, "GET", "/api/control/merchant/approvals")).json();
    const pending = list.requests.find((r: { status: string }) => r.status === "pending");
    hash = pending.payloadSha256;
    const self = await api(page, "POST", `/api/control/merchant/approvals/${pending.id}/decision`, { decision: "approve", reason: "self approval attempt", payloadSha256: hash });
    expect(self.status()).toBe(403);
    await signOut(page);
  });

  await test.step("a second person approves the exact hash; the exception is resolved", async () => {
    await signIn(page, "approver@straits-demo.example", info);
    await nav(page, "Approvals");
    const req = page.getByTestId("approval-request").first();
    await expect(req.getByTestId("approval-hash")).toHaveValue(hash);
    await screen(page, info, "approvals");
    await req.getByLabel("Reason for your decision").fill("Reviewed the payload and the cited evidence (fictional).");
    await req.getByRole("button", { name: "Approve version 1" }).click();
    await expect(page.getByRole("status").filter({ hasText: /Approved resolution version 1/ }).first()).toBeVisible({ timeout: 30_000 });
    await page.goto(`/control/merchant/exceptions/${EXCEPTION}`);
    await expect(page.getByTestId("exception-status")).toHaveText("Resolved");
  });

  await test.step("certificate (PDF) and the signed month-end pack from the Close cockpit", async () => {
    await page.goto(`/control/merchant/month-end?entity=${ENTITY}&month=${MONTH}`);
    const cert = page.getByTestId("generate-certificate");
    const pdf = await download(page, () => cert.getByRole("link", { name: "Generate the certificate (PDF)" }).click());
    expect(pdf.bytes.subarray(0, 5).toString()).toBe("%PDF-");
    const signed = await download(page, () => page.getByTestId("month-end-signed").click());
    expect(signed.bytes.subarray(0, 2).toString()).toBe("PK"); // a ZIP
    await screen(page, info, "close cockpit after the fix");
  });

  await test.step("export: the matched payments as CSV", async () => {
    await page.goto(`/control/merchant/exceptions?entity=${ENTITY}`);
    const csv = await download(page, () => page.getByTestId("export-matched-csv").click());
    expect(csv.name).toMatch(/\.csv$/);
    expect(csv.bytes.toString("utf8").split("\n")[0]).toContain(",");
  });
});
