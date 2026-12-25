import { expect, test } from "@playwright/test";
import { api, expectNoAxeViolations, expectNoOverflow, nav, shot, signIn, signOut, submitAndConfirm } from "./helpers";
import { PROVIDER_PAGES, reconciledDemo } from "./setup";

/*
 * The provider console (screens 10-12) for Provider Admin and Provider Ops: aggregates only without a grant, a
 * merchant URL refused, rows only under the merchant Admin's full grant, onboarding (column mapping, proposed policy
 * defaults the merchant's Admin may adopt, invitation records), theme preview, and pilot metrics fed by the
 * merchant's reviewers. axe 0 violations and no overflow on every provider page.
 */

test("provider console: aggregates only without a grant; merchant URLs refused; rows only under a full grant", async ({ page }, info) => {
  test.setTimeout(400_000);
  await reconciledDemo(page, info);
  await signIn(page, "ops@northwind-pay.example", info, /\/control\/merchant\/provider$/);
  await expect(page.getByTestId("brand-name")).toHaveText("Northwind Pay (fictional)");
  await expect(page.getByTestId("merchant-row")).toHaveCount(2);
  await expect(page.getByTestId("aggregates-only")).toHaveCount(2);
  await expect(page.getByRole("region", { name: "Merchants table" })).toContainText("91.3%");
  expect(await page.locator("main").innerText()).not.toMatch(/BK-\d/);
  await expectNoAxeViolations(page, `provider merchants (${info.project.name})`);
  await shot(page, info, "07-provider-merchants");
  // B155: "Export CSV" of the Merchants table holds its rows, aggregates only
  const [pm] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-provider-merchants-csv").click()]);
  expect(pm.suggestedFilename()).toMatch(/^clearline-provider-merchants-.+\.csv$/);
  const pmText = await (await import("node:fs/promises")).readFile((await pm.path())!, "utf8");
  const pmLines = pmText.trimEnd().split("\r\n");
  expect(pmLines[0]).toBe("merchant,payments,auto_match_rate_pct,exceptions_per_100_payments,batch_not_tied,batch_not_tied_per_100,oldest_open_exception_at,last_ingestion_at,access");
  expect(pmLines).toHaveLength(1 + await page.getByTestId("merchant-row").count());
  expect(pmText).toContain(",91.3,");
  expect(pmText).not.toMatch(/BK-\d/);
  // B195: the table keeps the CSV's order (by name) and the filter narrows it to the merchant typed
  const mrows = page.getByTestId("merchant-row");
  expect(pmLines.slice(1).map((l) => l.split(",")[0])).toEqual(await mrows.locator("> :first-child").allTextContents());
  await page.getByLabel("Filter merchants").fill("Straits");
  await expect(mrows).toHaveCount(1);
  await expect(mrows.first()).toContainText("Straits");
  await page.getByLabel("Filter merchants").fill("");
  await expect(mrows).toHaveCount(2);
  for (const theme of ["light", "dark"] as const) {
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    // the theme change animates colours: axe must read the settled ones, not a mid-transition blend
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await expectNoAxeViolations(page, `provider merchants with Export CSV, ${theme} (${info.project.name})`);
    if (process.env.MERCHANT_SCREENSHOT_DIR) await page.locator("main").screenshot({ path: `${process.env.MERCHANT_SCREENSHOT_DIR}/${info.project.name === "mobile" ? 390 : 1440}-provider-merchants-export-${theme}.jpg`, type: "jpeg", quality: 80 });
  }
  const merchants = (await (await api(page, "GET", "/api/control/merchant/provider/merchants")).json()).merchants as { merchantOrgId: string; name: string }[];
  const sg = merchants.find((m) => m.name.startsWith("Straits"))!;
  expect((await api(page, "GET", `/api/control/merchant/provider/merchants/${sg.merchantOrgId}/payments`)).status()).toBe(403);
  await page.goto(`/control/merchant/provider/merchants/${sg.merchantOrgId}`);
  await expect(page.getByTestId("no-grant")).toBeVisible();
  for (const path of ["/control/merchant/payments/BK-24817", "/control/merchant/exceptions/EX-BK-24823", "/control/merchant"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/not found/i);
  }
  expect((await api(page, "GET", "/api/control/merchant/payments/BK-24817")).status()).toBe(403);
  expect((await api(page, "POST", `/api/control/merchant/provider/onboarding/${sg.merchantOrgId}/invitations`, { email: "x@y.example", role: "viewer" })).status()).toBe(403);
  await signOut(page);

  // the merchant's Admin grants full access; the provider then sees rows (read-only); revoking takes them back
  await signIn(page, "admin@straits-demo.example", info);
  await nav(page, "Settings");
  await expect(page.getByTestId("grant-scope")).toContainText("Aggregates only");
  await submitAndConfirm(page, () => page.getByRole("button", { name: "Grant the provider full read access" }).click(), /your provider can now read/);
  await signOut(page);
  await signIn(page, "ops@northwind-pay.example", info, /\/control\/merchant\/provider$/);
  await page.getByRole("link", { name: "View payments" }).click();
  await expect(page.getByRole("region", { name: "Merchant payments table" })).toContainText("BK-24817");
  // B158: "Export CSV" of this merchant's payments, only under the full grant: the table's rows, nothing more
  const [mp] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-merchant-payments-csv").click()]);
  expect(mp.suggestedFilename()).toBe("clearline-merchant-payments-straits-demo-group.csv");
  const mpLines = (await (await import("node:fs/promises")).readFile((await mp.path())!, "utf8")).trimEnd().split("\r\n");
  expect(mpLines[0]).toBe("order,explanation,rule,bank_evidence,settled");
  expect(mpLines).toHaveLength(1 + await page.getByRole("region", { name: "Merchant payments table" }).locator("tbody tr").count());
  expect(mpLines.some((l) => l.startsWith("BK-24817,"))).toBe(true);
  // B196: the table keeps the CSV's order (by order id) and the filter narrows it to the order typed
  const prow = page.getByTestId("merchant-payment-row");
  expect(mpLines.slice(1, 51).map((l) => l.split(",")[0])).toEqual(await prow.locator("> :first-child").allTextContents());
  await page.getByLabel("Filter payments").fill("BK-24817");
  await expect(prow).toHaveCount(1);
  await page.getByLabel("Filter payments").fill("");
  for (const theme of ["light", "dark"] as const) {
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await expectNoAxeViolations(page, `provider merchant payments with Export CSV, ${theme} (${info.project.name})`);
    await expectNoOverflow(page, `provider merchant payments, ${theme} (${info.project.name})`);
    if (process.env.MERCHANT_SCREENSHOT_DIR) await page.locator("main").screenshot({ path: `${process.env.MERCHANT_SCREENSHOT_DIR}/${info.project.name === "mobile" ? 390 : 1440}-provider-merchant-payments-export-${theme}.jpg`, type: "jpeg", quality: 80 });
  }
  await signOut(page);
  await signIn(page, "admin@straits-demo.example", info);
  await nav(page, "Settings");
  await submitAndConfirm(page, () => page.getByRole("button", { name: "Revoke full access (aggregates only)" }).click(), /aggregates only again/);
  await signOut(page);
  await signIn(page, "ops@northwind-pay.example", info, /\/control\/merchant\/provider$/);
  expect((await api(page, "GET", `/api/control/merchant/provider/merchants/${sg.merchantOrgId}/payments`)).status()).toBe(403);
  expect((await api(page, "GET", `/api/control/merchant/exports/provider-merchant-payments/${sg.merchantOrgId}`)).status()).toBe(403);
});

test("onboarding: column mapping, proposed defaults adopted by the merchant's Admin, an invitation record, theme preview", async ({ page }, info) => {
  test.setTimeout(400_000);
  await signIn(page, "admin@northwind-pay.example", info, /\/control\/merchant\/provider$/);
  await nav(page, "Onboarding");
  await page.getByLabel("Merchant", { exact: true }).selectOption({ label: "Straits Demo Group (fictional)" });
  await page.getByRole("button", { name: "Open" }).click();
  await expect(page.getByTestId("theme-preview")).toContainText("Northwind Pay (fictional)");
  const editor = page.getByLabel("Column mapping (JSON)");
  await editor.fill("{ not json");
  await page.getByRole("button", { name: "Save column mapping" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Not sent: This is not valid JSON" })).toBeVisible();
  await editor.fill(JSON.stringify({ provider: "Northwind Pay (fictional)", columns: { "Order": "orderId" } }));
  await page.getByRole("button", { name: "Save column mapping" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "mapping has no column for orderAmount" })).toBeVisible();
  await page.reload();
  await submitAndConfirm(page, () => page.getByRole("button", { name: "Save column mapping" }).click(), /Saved: 31 columns mapped \(revision 1\)/);
  await page.getByLabel("Tolerance cap (entity currency)").fill("4.00");
  await submitAndConfirm(page, () => page.getByRole("button", { name: "Propose these defaults" }).click(), /Proposed \(revision 2\)/);
  await page.getByLabel("Email").fill("new.analyst@straits-demo.example");
  await page.getByLabel("Role at the merchant").selectOption("viewer");
  await submitAndConfirm(page, () => page.getByRole("button", { name: "Record invitation" }).click(), /Invitation recorded for new.analyst@straits-demo.example/);
  await expect(page.getByTestId("invitation-command")).toContainText("scripts/control/admin.ts accept-invitation ");
  await expectNoAxeViolations(page, `onboarding (${info.project.name})`);
  await shot(page, info, "08-provider-onboarding", { fullPage: true });
  await signOut(page);

  await signIn(page, "ops@northwind-pay.example", info, /\/control\/merchant\/provider$/);
  await nav(page, "Onboarding");
  await expect(page.getByRole("button", { name: "Save column mapping" })).toHaveCount(0);
  await expect(page.getByText("You are Provider Ops")).toBeVisible();
  await signOut(page);

  await signIn(page, "admin@straits-demo.example", info);
  await page.goto("/control/merchant/settings?tab=rules");
  await expect(page.getByTestId("provider-proposal")).toContainText("capped at 4.00");
  const sg01 = page.getByRole("article").filter({ hasText: "ENT-SG-01" });
  await sg01.getByLabel("Tolerance cap (entity currency)").fill("4.00");
  await submitAndConfirm(page, () => sg01.getByRole("button", { name: "Save policy for ENT-SG-01" }).click(), /policy of ENT-SG-01 is now revision 2/);
  await expectNoAxeViolations(page, `merchant settings (${info.project.name})`);
  await signOut(page);
  await signIn(page, "finance@straits-demo.example", info);
  await page.goto("/control/merchant/settings?tab=rules");
  await expect(page.getByText("Read-only for Finance").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /Save policy/ })).toHaveCount(0);
});

test("pilot metrics: a reviewer marks sampled matches, minutes are logged, the provider sees the totals only", async ({ page }, info) => {
  test.setTimeout(400_000);
  await signIn(page, "finance@straits-demo.example", info);
  await nav(page, "Pilot metrics");
  const rows = page.getByRole("region", { name: "Reviewed sample table" }).locator("tbody tr");
  await submitAndConfirm(page, () => rows.nth(0).getByRole("button", { name: /correct$/ }).click(), /you marked .* correct/);
  await submitAndConfirm(page, () => rows.nth(1).getByRole("button", { name: /wrong$/ }).click(), /you marked .* wrong/);
  await expect(page.getByTestId("metric-wrong")).toHaveText("1 of 2");
  await page.getByLabel("Minutes spent on reconciliation").fill("35");
  await submitAndConfirm(page, () => page.getByRole("button", { name: "Log minutes" }).click(), /your minutes are logged/);
  await expect(page.getByTestId("metric-minutes")).toHaveText("35");
  // B154: "Export CSV" of the reviewed sample holds the two reviews just made, in the table's order
  const [ps] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-pilot-sample-csv").click()]);
  expect(ps.suggestedFilename()).toMatch(/^clearline-pilot-sample-.+\.csv$/);
  const psLines = (await (await import("node:fs/promises")).readFile((await ps.path())!, "utf8")).trimEnd().split("\r\n");
  expect(psLines[0]).toBe("payment,explanation,rule,reviewed,correct,wrong,reviews");
  expect(psLines).toHaveLength(1 + await rows.count());
  expect(psLines[1]).toMatch(/,yes,1,0,correct /);
  expect(psLines[2]).toMatch(/,yes,0,1,wrong /);
  // B194: the table keeps the CSV's order and the filter narrows it to the one payment typed
  expect(psLines.slice(1).map((l) => l.split(",")[0])).toEqual(await rows.locator("> :first-child").allTextContents());
  const firstId = psLines[1].split(",")[0];
  await page.getByLabel("Filter the sample").fill(firstId);
  await expect.poll(async () => (await rows.locator("> :first-child").allTextContents()).every((t) => t.includes(firstId)) && await rows.count() < psLines.length - 1).toBe(true);
  await page.getByLabel("Filter the sample").fill("");
  for (const theme of ["light", "dark"] as const) {
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    // the theme change animates colours: axe must read the settled ones, not a mid-transition blend
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await expectNoAxeViolations(page, `merchant pilot with Export CSV, ${theme} (${info.project.name})`);
    if (process.env.MERCHANT_SCREENSHOT_DIR) await page.locator("section", { has: page.getByTestId("export-pilot-sample-csv") }).screenshot({ path: `${process.env.MERCHANT_SCREENSHOT_DIR}/${info.project.name === "mobile" ? 390 : 1440}-pilot-sample-export-${theme}.jpg`, type: "jpeg", quality: 80 });
  }
  await expectNoAxeViolations(page, `merchant pilot (${info.project.name})`);
  await signOut(page);
  await signIn(page, "admin@northwind-pay.example", info, /\/control\/merchant\/provider$/);
  await nav(page, "Pilot metrics");
  const t = page.getByRole("region", { name: "Pilot metrics per merchant table" });
  await expect(t).toContainText("1 of 2");
  await expect(t).toContainText("35");
  expect(await page.locator("main").innerText()).not.toMatch(/BK-\d/);
  // B198: the table filters to the merchant typed
  const pilotRows = await page.getByTestId("pilot-merchant-row").count();
  await page.getByLabel("Filter merchants").fill("Straits");
  await expect(page.getByTestId("pilot-merchant-row")).toHaveCount(1);
  await page.getByLabel("Filter merchants").fill("");
  await expect(page.getByTestId("pilot-merchant-row")).toHaveCount(pilotRows);
  await shot(page, info, "09-provider-pilot-metrics");
  // B156: "Export CSV" of the Per merchant table holds its rows, aggregates only
  const [pp] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-provider-pilot-csv").click()]);
  expect(pp.suggestedFilename()).toMatch(/^clearline-provider-pilot-.+\.csv$/);
  const ppText = await (await import("node:fs/promises")).readFile((await pp.path())!, "utf8");
  const ppLines = ppText.trimEnd().split("\r\n");
  expect(ppLines[0]).toBe("merchant,payments,matched_automatically_pct,reviewed,reviewed_wrong,exceptions_per_100_payments,open_exceptions,reconciled_payments,batch_not_tied,median_minutes_to_resolve,batches,batches_tied,minutes_logged");
  expect(ppLines).toHaveLength(1 + await t.locator("tbody tr").count());
  expect(ppLines.find((l) => l.startsWith("Straits"))).toMatch(/,2,1,.*,35$/);
  expect(ppText).not.toMatch(/BK-\d/);
  for (const theme of ["light", "dark"] as const) {
    await page.evaluate((th) => { document.documentElement.dataset.theme = th; }, theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await expectNoAxeViolations(page, `provider pilot metrics with Export CSV, ${theme} (${info.project.name})`);
    if (process.env.MERCHANT_SCREENSHOT_DIR) await page.locator("main").screenshot({ path: `${process.env.MERCHANT_SCREENSHOT_DIR}/${info.project.name === "mobile" ? 390 : 1440}-provider-pilot-export-${theme}.jpg`, type: "jpeg", quality: 80 });
  }
  for (const path of PROVIDER_PAGES) {
    await page.goto(path);
    await expectNoAxeViolations(page, `${path} (${info.project.name})`);
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await expectNoOverflow(page, `${path} at ${width}px`);
    }
    await page.setViewportSize(info.project.use.viewport!);
  }
});
