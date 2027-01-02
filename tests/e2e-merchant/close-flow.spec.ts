import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { ownerQuery, resetMerchantDatabase } from "./db";
import { api, download, expectNoAxeViolations, expectNoOverflow, nav, shot, signIn, signOut, submitAndConfirm } from "./helpers";
import { showFilters } from "../phone-filters";
/** CLEARLINE_SHELL_SHOTS=<dir> saves the v4 PR screenshots. */
const shots = process.env.CLEARLINE_SHELL_SHOTS;

/*
 * Step 12/12: the whole close, end to end, on the v3 screens, on the real stack (Better Auth sign-in, PostgreSQL with
 * forced RLS, recorded chain data, two-person approval bound to a hash). Sign-up itself is covered by
 * tests/e2e-onboarding/self-signup.spec.ts; this spec starts from a signed-in company with seeded, fictional data:
 *   reconcile → Close cockpit ("Can I close?") → exceptions by type → the inbox filtered to that type → the exception
 *   → the payment with its explanation → propose a fix → a second person rejects it → version 2 → approved by its
 *   exact hash → certificate PDF →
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

/** Propose the resolution (evidence already attached); the preparer's own approval is refused. Returns the bound hash. */
async function propose(page: Page, note: string, version: number): Promise<string> {
  await page.getByLabel("Proposed resolution", { exact: true }).fill(note);
  await submitAndConfirm(page, () => page.getByRole("button", { name: "Propose resolution for approval" }).click(), new RegExp(`Sent for approval: version ${version}`));
  const list = await (await api(page, "GET", "/api/control/merchant/approvals")).json();
  const pending = list.requests.find((r: { status: string }) => r.status === "pending");
  const self = await api(page, "POST", `/api/control/merchant/approvals/${pending.id}/decision`, { decision: "approve", reason: "self approval attempt", payloadSha256: pending.payloadSha256 });
  expect(self.status()).toBe(403);
  return pending.payloadSha256 as string;
}

/** A different approver decides the exact version they reviewed, with a reason. */
async function decide(page: Page, info: TestInfo, hash: string, decision: "approve" | "reject", version: number) {
  await nav(page, "Approvals");
  const req = page.getByTestId("approval-request").first();
  await expect(req.getByTestId("approval-hash")).toHaveValue(hash);
  await screen(page, info, `approvals (version ${version})`);
  await req.getByLabel("Reason for your decision").fill(decision === "approve" ? "Reviewed the payload and the cited evidence (fictional)." : "The note does not name the balance link; please cite it (fictional).");
  await req.getByRole("button", { name: decision === "approve" ? `Approve version ${version}` : "Reject" }).click();
  const done = decision === "approve" ? `Approved resolution version ${version}` : `Rejected resolution version ${version}`;
  await expect(page.getByRole("status").filter({ hasText: new RegExp(done) }).first()).toBeVisible({ timeout: 30_000 });
}

test("Step 12: reconcile → Close cockpit → exception by type → payment explained → rejected, then approved fix → certificate → signed pack → export", async ({ page }, info) => {
  test.setTimeout(360_000);
  await resetMerchantDatabase();

  await test.step("sign in and read the month (reconcile)", async () => {
    await signIn(page, "ops@straits-demo.example", info);
    await submitAndConfirm(page, () => page.getByRole("button", { name: `Run reconciliation for ${ENTITY}` }).click(), /Reconciled 4 payments/);
    // B164: Payment Operations cannot export, so the Daily report shows no Export CSV, and the server refuses the link too
    await page.goto("/control/merchant");
    await expect(page.getByTestId("export-daily-report-csv")).toHaveCount(0);
    expect((await api(page, "GET", "/api/control/merchant/exports/daily-report?date=2026-01-01")).status()).toBe(403);
  });

  await test.step("Close cockpit: can I close the month, with exceptions by type", async () => {
    await page.goto(`/control/merchant/month-end?entity=${ENTITY}&month=${MONTH}`);
    const cockpit = page.getByTestId("close-cockpit");
    await expect(cockpit.getByRole("heading", { name: `Can I close ${MONTH}?` })).toBeVisible();
    await expect(page.getByTestId("auto-match-rate")).not.toBeEmpty();
    // v3 D3: the mockup's header: "Close <Month Year>", the one-line answer, and the open exceptions as a link
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^Close [A-Z][a-z]+ \d{4}$/);
    await expect(page.getByTestId("close-answer")).toHaveText(/^Can this period be closed\? /);
    await expect(page.getByTestId("review-exceptions")).toHaveText(/^Review \d+ exceptions?$/);
    await expect(page.getByTestId("export-evidence-pack")).toHaveCount(0); // payment operations cannot export
    await expect(page.getByTestId("exceptions-by-type")).toBeVisible();
    // v3 D3 part 2: "Blockers to close" with an owner per line, ending with the month sign-off (not done while open)
    const blockers = page.getByTestId("blockers-to-close");
    await expect(blockers.getByRole("heading", { name: "Blockers to close" })).toBeVisible();
    await expect(blockers.locator("li").first()).toContainText(/: \d+ open/);
    await expect(blockers.locator("li").first()).toContainText(/Payment Operations|Finance|Approver|Admin|Unassigned/);
    await expect(page.getByTestId("blocker-signoff")).toHaveAttribute("data-done", "false");
    // v3 D3 part 3: "Needs attention" — the open exceptions with their clear line, a status chip and a signed residual
    const attention = page.getByTestId("needs-attention");
    await expect(attention.getByRole("heading", { name: /Needs attention \(\d+\)/ })).toBeVisible();
    await expect(attention.getByTestId("attention-row").first()).toBeVisible();
    await expect(attention.getByTestId("attention-minirail").first()).toBeVisible();
    await expect(attention.getByText(EXCEPTION, { exact: false }).first()).toBeVisible();
    await expect(attention.getByText(/to move · /)).toBeVisible();
    // payment operations cannot export: the certificate is offered to Finance, an Approver or an Admin (checked below)
    await expect(page.getByTestId("generate-certificate")).toHaveCount(0);
    // and the server refuses the direct links too, not just the hidden button
    for (const format of ["pdf", "signed", "csv"]) {
      const r = await api(page, "GET", `/api/control/merchant/exports/month-end?entity=${ENTITY}&month=${MONTH}&format=${format}`);
      expect(r.status(), `month-end ${format} as payment operations`).toBe(403);
    }
    // B159: no "Export CSV" of Open exceptions by type for payment operations, and the direct link is refused
    await expect(page.getByTestId("export-close-types-csv")).toHaveCount(0);
    expect((await api(page, "GET", `/api/control/merchant/exports/close-types?entity=${ENTITY}&month=${MONTH}`)).status(), "close-types CSV as payment operations").toBe(403);
    // B266: nor of Net movement by account
    await expect(page.getByTestId("export-net-movement-csv")).toHaveCount(0);
    expect((await api(page, "GET", `/api/control/merchant/exports/net-movement?entity=${ENTITY}&month=${MONTH}`)).status(), "net-movement CSV as payment operations").toBe(403);
    await screen(page, info, "close cockpit");
    if (process.env.MERCHANT_SCREENSHOT_DIR) { // the PR screenshots, light and dark (the theme cookie the toggle writes)
      const origin = new URL(page.url()).origin;
      for (const theme of ["light", "dark"] as const) {
        await page.context().addCookies([{ name: "clearline_theme", value: theme, url: origin }]);
        await page.reload();
        await shot(page, info, `close-cockpit-${theme}`);
        await shot(page, info, `close-cockpit-blockers-${theme}`, info.project.name === "mobile" ? { locator: "[data-testid=blockers-to-close]" } : { scrollTo: "#can-close" });
        await shot(page, info, `close-cockpit-attention-${theme}`, info.project.name === "mobile" ? { locator: "[data-testid=needs-attention]" } : { scrollTo: "#attention" });
      }
      await page.context().addCookies([{ name: "clearline_theme", value: "light", url: origin }]);
    }
  });

  await test.step("a type row opens the inbox filtered to that entity and type", async () => {
    const typeLink = page.getByTestId("exceptions-by-type").getByRole("rowheader").getByRole("link").first();
    await typeLink.click();
    await expect(page).toHaveURL(new RegExp(`/control/merchant/exceptions\\?entity=${ENTITY}&type=`));
    // B363: on a phone the filters fold behind "Filters", which says how many are on
    if (info.project.name === "mobile") {
      await expect(page.getByTestId("type-filter")).toBeHidden();
      await expect(page.getByTestId("phone-filters-toggle")).toHaveText("Filters · 2 on");
      await page.getByTestId("phone-filters-toggle").click();
    }
    await expect(page.getByTestId("type-filter")).toBeVisible();
    // B234 (mockup 05 "Owner: Me, Unassigned", "SLA: > 2 days"): the two choices are offered and kept in the address
    await expect(page.locator("#f-owner option[value=mine]")).toHaveText("Me and unassigned");
    await expect(page.locator("#f-sla option[value='2d']")).toHaveText("Older than 2 days");
    await screen(page, info, "exceptions inbox by type");
  });

  await test.step("the exception and its payment, with the explanation of how it was decided", async () => {
    await page.goto(`/control/merchant/exceptions/${EXCEPTION}`);
    await expect(page.getByTestId("exception-reason")).toContainText("1,760.00 USDT of 2,000.00 USDT");
    // W3: the clear line on the exception page, from the merchant engine's own record of the payment
    await expect(page.getByTestId("exception-rail").getByRole("list", { name: "Clear line" }).getByRole("listitem")).toHaveCount(5);
    // W3 part 2: where the money went, from the same record; the shortfall is the signed residual, outside the band
    const exWf = page.getByTestId("exception-waterfall");
    await expect(exWf.getByRole("rowheader", { name: "Invoice amount" })).toBeVisible();
    await expect(exWf.locator("tr[data-kind=residual]")).toContainText(/Difference \(outside/);
    await expect(exWf.locator("tr[data-kind=residual] td").last()).toHaveText(/^-/);
    // B254: "Ask the customer" opens a draft email from the stored facts, to copy; Clearline never sends it
    const draft = page.getByTestId("customer-email");
    await draft.getByText("See the draft email").click();
    await expect(page.getByTestId("customer-email-subject")).toContainText("Invoice BK-24823");
    await expect(page.getByTestId("customer-email-body")).toContainText("Transaction hash: ");
    await expect(page.getByTestId("customer-email-body")).toContainText("Hello [name],");
    await expect(draft.getByRole("button", { name: "Copy the email" })).toBeVisible();
    await shot(page, info, "exception-customer-email-dark", { locator: "[data-testid=suggested-fix]" });
    await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
    await page.evaluate(() => new Promise(requestAnimationFrame).then(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null)))));
    await expectNoAxeViolations(page, `exception draft email, light (${info.project.name})`);
    await shot(page, info, "exception-customer-email-light", { locator: "[data-testid=suggested-fix]" });
    await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
    await page.evaluate(() => new Promise(requestAnimationFrame).then(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null)))));
    await screen(page, info, "exception");
    await page.goto("/control/merchant/payments/BK-24823");
    await expect(page.getByTestId("deciding-step")).toBeVisible();
    // B160: Payment Operations cannot export, so no Export CSV on the audit history, and the server refuses the link too
    await expect(page.getByTestId("export-payment-audit-csv")).toHaveCount(0);
    expect((await api(page, "GET", "/api/control/merchant/exports/payment-audit?order=BK-24823")).status()).toBe(403);
    // B259: nor on its differences
    await expect(page.getByTestId("export-payment-differences-csv")).toHaveCount(0);
    expect((await api(page, "GET", "/api/control/merchant/exports/payment-differences?order=BK-24823")).status()).toBe(403);
    await expect(page.getByTestId("part-chain")).toBeVisible();
    // v4 M3b: the lineage Chain event → Normalized transfer → Match → Journal entry → Xero sync, nothing written to Xero
    const lineage = page.getByTestId("tx-lineage");
    await expect(lineage.getByRole("listitem")).toHaveCount(5);
    await expect(page.getByTestId("lineage-normalized")).toContainText("decimals");
    // B228 (mockup 03): the fixture's TRON USDT is the issuer's own contract, so the step says so
    await expect(page.getByTestId("lineage-normalized-badge")).toHaveText("Verified issuer contract");
    // B229: the fixture's hash is fictional ("fict_…", not a chain hash), so it is never linked to an explorer
    await expect(page.getByTestId("lineage-chain")).toContainText("40 confirmations");
    await expect(page.getByTestId("lineage-chain-explorer")).toHaveCount(0);
    // B230 (mockup 03 "RAW EVENT"): the stored Transfer event under the lineage
    await expect(page.getByTestId("tx-raw-event").getByRole("heading", { name: "Raw event" })).toBeVisible();
    await expect(page.getByTestId("tx-raw-event-json")).toContainText('"event": "Transfer"');
    await expect(page.getByTestId("lineage-sync")).toContainText("Xero");
    // W3: the same five stages on the payment page; the chain stage is proven (a final on-chain transfer is linked)
    const rail = page.getByTestId("payment-rail").getByRole("list", { name: "Clear line" });
    await expect(rail.getByRole("listitem")).toHaveCount(5);
    await expect(rail.locator("[data-rail-node]").nth(2)).toHaveAttribute("data-rail-node", "proven");
    await expect(page.getByTestId("payment-waterfall").locator("tr[data-kind=received]")).toBeVisible();
    await expect(page.getByTestId("payment-waterfall").locator("figcaption")).toHaveText(/Received/);
    await screen(page, info, "payment detail");
    // W3: a MiniRail in every row of the payments and exceptions tables, named by its own summary
    await page.goto("/control/merchant/payments");
    const rows = page.getByTestId("payment-row");
    const table = page.getByRole("region", { name: "Payments table" });
    // v4 (mockup 02): the mockup's columns first; at 1440 px every one of them, Status and Amount included, is on screen
    await rows.first().waitFor(); // past the loading skeleton
    const heads = (await table.getByRole("columnheader").allInnerTexts()).map((x) => x.trim().toLowerCase().replace(/ \(.*$/, ""));
    expect(heads).toEqual(["invoice", "time", "chain", "token", "tx hash", "from", "to", "amount", "finality", "status"]);
    if (info.project.name !== "mobile") await expect(table.getByRole("columnheader", { name: "Status" })).toBeInViewport({ ratio: 1 });
    // a payment that is not closed names its cause; the engine's decision stays beside it for a screen reader
    await expect(rows.filter({ hasText: "BK-24823" }).getByTestId("payment-cause")).toHaveText("Underpaid");
    // B227 (mockup 02): "View: Default" and "Columns" sit at the right of the filter row; at 1440 px on the same line
    const viewCols = page.getByTestId("tx-view-columns");
    await expect(viewCols.getByText(/^View: /)).toBeVisible();
    await expect(viewCols.getByRole("button", { name: "Columns" })).toBeVisible();
    await expect(table.getByRole("button", { name: "Columns" })).toHaveCount(0);
    if (info.project.name !== "mobile") {
      const search = await page.getByTestId("tx-toolbar").getByRole("searchbox").boundingBox();
      const colsBox = await viewCols.getByRole("button", { name: "Columns" }).boundingBox();
      expect(search && colsBox && Math.abs(search.y + search.height / 2 - (colsBox.y + colsBox.height / 2))).toBeLessThan(4);
      expect(colsBox!.x).toBeGreaterThan(search!.x + search!.width);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    await viewCols.getByRole("button", { name: "Columns" }).click();
    await viewCols.getByRole("checkbox", { name: "Clear line" }).check();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("payment-minirail")).toHaveCount(await rows.count());
    await expect(page.getByTestId("payment-minirail").first().getByRole("img")).toHaveAttribute("aria-label", /.+/);
    // v4 M3b (B137): the columns a person shows or hides are kept in this browser, so the page comes back the same way
    await page.reload();
    await rows.first().waitFor();
    await expect(page.getByTestId("payment-minirail")).toHaveCount(await rows.count());
    await viewCols.getByRole("button", { name: "Columns" }).click();
    await viewCols.getByRole("checkbox", { name: "Clear line" }).uncheck();
    await page.keyboard.press("Escape");
    await page.reload();
    await rows.first().waitFor();
    await expect(page.getByTestId("payment-minirail")).toHaveCount(0);
    await viewCols.getByRole("button", { name: "Columns" }).click();
    await viewCols.getByRole("checkbox", { name: "Clear line" }).check();
    await page.keyboard.press("Escape");
    // v4: the transaction column: a truncated hash with its copy button (the full hash is the accessible name)
    const tx = page.getByTestId("payment-tx").first();
    await expect(tx.getByRole("button", { name: /^Copy transaction hash / })).toBeVisible();
    // B329 (mockup 02: "9f3a…c21e ↗"): a hash a block explorer can open is itself the link, in the accent colour with
    // "↗" (the format check is in tests/hashlink-text.test.ts); this suite's fictional hashes have no explorer page,
    // so they stay ink text with no "↗" and no link
    const txLink = tx.getByRole("link", { name: /, transaction hash .+, open in the .+ block explorer \(new tab\)$/ });
    if (await txLink.count()) {
      await expect(txLink).toContainText("↗");
      const txColours = await txLink.evaluate((a) => {
        const probe = a.parentElement!.appendChild(document.createElement("span"));
        probe.style.color = "var(--cl-accent)";
        const accent = getComputedStyle(probe).color; probe.remove();
        return { link: getComputedStyle(a).color, accent };
      });
      expect(txColours.link, "hash link in the accent colour").toBe(txColours.accent);
    } else {
      await expect(tx).not.toContainText("↗");
      await expect(tx.getByRole("link")).toHaveCount(0);
    }
    // v4: status tabs with counts (All = the list without a status) and a finality cell on every row with a transfer
    // v4 M3b: the page is called Transactions, with the count of payments beside it (mockup 02)
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^Transactions \d[\d,]*$/);
    const tabs = page.getByTestId("payment-tabs");
    await expect(tabs.getByRole("link", { name: /^All \d/ })).toHaveAttribute("aria-current", "page");
    await expect(tabs.getByRole("link", { name: /^Exceptions \d/ })).toBeVisible();
    await expect(tabs.getByRole("link", { name: /^Pending finality \d/ })).toBeVisible();
    await expect(page.getByTestId("payment-finality").first()).toBeVisible();
    await expect(page.getByTestId("chain-badge").first()).toHaveText(/TRON|Ethereum/);
    await expect(page.getByTestId("token-badge").first()).toHaveText(/USD[CT]/);
    // v4 M3b: the amount in token units, with a USD line that is either from a recorded rate or says there is none
    await expect(page.getByTestId("payment-amount").first()).toHaveText(/\d[\d,]*(\.\d+)? USD[CT]/);
    // v4 M3b: the sender address and the receiving wallet (its name when the entity gave it one)
    await expect(page.getByTestId("payment-from").first()).toBeVisible();
    await expect(page.getByTestId("payment-to").first()).toBeVisible();
    await expect(page.getByTestId("payment-amount").first().locator('[data-testid="payment-usd"], [data-testid="payment-usd-none"]').first()).toBeVisible();
    if (shots) await page.screenshot({ path: `${shots}/transactions-${info.project.name === "mobile" ? 390 : 1440}.png` });
    // B224 (mockup 02 "From: Lumen Retail"): a matched payment whose invoice names its customer (here the accounting
    // system's contact, B127) names who paid in "From", the address on hover; an exception keeps the sender address
    const upFrom = "00000000-0000-4000-8000-00000000e224";
    await ownerQuery("alter table ledger_invoices disable trigger user");
    try {
      await ownerQuery(`insert into ledger_invoices (org_id, entity_id, invoice_number, order_ref, contact, currency, total_minor, status, issued_on, due_on, upload_id, source_row, uploaded_by)
        select i.org_id, i.entity_id, i.order_id, null, 'Harbor Goods (fictional)', 'SGD', 100, 'open', '2026-11-01', '2026-11-30', $1, 1, (select id from users limit 1)
        from invoices i where i.order_id in ('BK-24817', 'BK-24823')`, [upFrom]);
    } finally { await ownerQuery("alter table ledger_invoices enable trigger user"); }
    try {
      await page.goto("/control/merchant/payments?search=BK-2481");
      const matchedRow = page.getByRole("row").filter({ has: page.getByTestId("payment-open").filter({ hasText: "BK-24817" }) });
      // the sender address stays in the accessible name (screen readers) and on hover
      await expect(matchedRow.getByTestId("payment-from-payer")).toHaveText(/^Harbor Goods \(fictional\) \(\S{6,}\)$/);
      await expect(matchedRow.getByTestId("payment-from-payer")).toHaveAttribute("title", /^Harbor Goods \(fictional\) · \S{6,}$/);
      await page.goto("/control/merchant/payments?search=BK-24823");
      const exceptionRow = page.getByRole("row").filter({ has: page.getByTestId("payment-open").filter({ hasText: "BK-24823" }) });
      await expect(exceptionRow.getByTestId("payment-from")).toBeVisible();
      await expect(exceptionRow.getByTestId("payment-from-payer")).toHaveCount(0);
      await page.goto("/control/merchant/payments?search=BK-2481");
      await screen(page, info, "transactions: From names the payer");
      if (shots) for (const theme of ["dark", "light"] as const) {
        await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
        await page.screenshot({ path: `${shots}/${info.project.name === "mobile" ? 390 : 1440}-tx-from-payer-${theme}.jpg`, type: "jpeg", quality: 80, fullPage: info.project.name === "mobile" });
      }
    } finally { await ownerQuery("delete from ledger_invoices where upload_id = $1", [upFrom]); }
    await page.goto("/control/merchant/payments?result=exception");
    // v4 M3b part 2 (mockup 03): the row opens the detail panel beside the list; tabs, then Escape back to the row
    await page.getByTestId("payment-open").filter({ hasText: "BK-24823" }).click();
    const panel = page.getByTestId("tx-panel");
    await expect(panel).toBeFocused();
    await expect(page).toHaveURL(/result=exception&open=BK-24823/);
    await expect(panel.getByTestId("tx-lineage").getByRole("listitem")).toHaveCount(5);
    // axe cannot judge text painted in exactly its background colour, so the filled button is checked here
    // B231: the filled button is "Propose a resolution…" for a role that works exceptions, "Open exception" for a reader
    const [ink, fill] = await panel.getByTestId(/^tx-panel-(propose|exception)$/).evaluate((el) => { const c = getComputedStyle(el); return [c.color, c.backgroundColor]; });
    expect(ink).not.toBe(fill);
    await screen(page, info, "transaction panel: lineage");
    for (const [tab, text] of [["Details", /Tx hash/], ["Match", /Decided at step/], ["Activity", /Reconciled by Clearline/], ["Raw", /"amountBaseUnits": "\d+"/]] as const) {
      await panel.getByRole("link", { name: tab, exact: true }).click();
      await expect(panel.getByRole("link", { name: tab, exact: true })).toHaveAttribute("aria-current", "page");
      await expect(panel).toContainText(text);
      await screen(page, info, `transaction panel: ${tab}`);
    }
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await expect(page).toHaveURL(/payments\?result=exception#tx-BK-24823$/);
    // B223 (mockup 03 "2,487.60 USDT from Lumen Retail"): a matched payment whose invoice names its customer (here the
    // accounting system's contact, B127) says who paid, with the invoice as a chip
    const up = "00000000-0000-4000-8000-00000000e223";
    await ownerQuery("alter table ledger_invoices disable trigger user");
    try {
      await ownerQuery(`insert into ledger_invoices (org_id, entity_id, invoice_number, order_ref, contact, currency, total_minor, status, issued_on, due_on, upload_id, source_row, uploaded_by)
        select i.org_id, i.entity_id, i.order_id, null, 'Harbor Goods (fictional)', 'SGD', 100, 'open', '2026-11-01', '2026-11-30', $1, 1, (select id from users limit 1)
        from invoices i where i.order_id = 'BK-24817'`, [up]);
    } finally { await ownerQuery("alter table ledger_invoices enable trigger user"); }
    try {
      await page.goto("/control/merchant/payments?open=BK-24817");
      await expect(panel.getByRole("heading", { level: 2 })).toContainText("from Harbor Goods (fictional)");
      await expect(panel.getByTestId("tx-panel-invoice")).toHaveText("BK-24817");
      await screen(page, info, "transaction panel: matched, names the payer");
      if (shots) for (const theme of ["dark", "light"] as const) {
        await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
        await page.screenshot({ path: `${shots}/${info.project.name === "mobile" ? 390 : 1440}-tx-panel-payer-${theme}.jpg`, type: "jpeg", quality: 80, fullPage: info.project.name === "mobile" });
      }
    } finally { await ownerQuery("delete from ledger_invoices where upload_id = $1", [up]); }
    // v4 M1: the chain's own log is shown where the continuous reader keeps one, and said to be missing where it does not
    await page.goto("/control/merchant/payments?open=BK-24823&tab=raw");
    await expect(panel.getByTestId("chain-log-none")).toContainText("No chain log is available here");
    // the demo's transaction hashes are words, which a real log can never have: one stored payment gets a real-looking one
    const logTx = "0x" + "7e".repeat(32), blockHash = "0x" + "12".repeat(32);
    const [paid] = await ownerQuery<{ order_id: string; org_id: string; entity_id: string; contract: string; amount: string; decimals: number; src: string; block: string }>(`update match_records m set chain = jsonb_set(chain, '{transfers,0,txHash}', to_jsonb($1::text)) from invoices i
        where i.org_id = m.org_id and i.order_id = m.order_id and m.order_id = (select min(order_id) from match_records where chain->'transfers'->0->>'network' = 'ethereum')
        returning m.order_id, m.org_id, i.entity_id, m.chain->'transfers'->0->>'tokenContract' as contract, m.chain->'transfers'->0->>'amountBaseUnits' as amount, (m.chain->'transfers'->0->>'decimals')::int as decimals, m.chain->'transfers'->0->>'from' as src, m.chain->'transfers'->0->>'block' as block`, [logTx]);
    expect(paid, "the demo has a matched Ethereum payment").toBeTruthy();
    const raw = { address: paid.contract, topics: ["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"], data: "0x" + BigInt(paid.amount).toString(16).padStart(64, "0"), blockNumber: paid.block, blockHash, transactionHash: logTx, logIndex: 0 };
    const [w] = await ownerQuery<{ id: string }>("insert into entity_wallets (org_id, entity_id, network, address, label) values ($1, $2, 'ethereum', $3, 'Followed (fictional)') returning id", [paid.org_id, paid.entity_id, "0x" + "ab".repeat(20)]);
    await ownerQuery("insert into chain_streams (org_id, entity_id, wallet_id, chain_id, version, start_block, cursor_block, final_block, head_block, checkpoints) values ($1, $2, $3, 1, 1, $4, $4, $4, $4, '[]')", [paid.org_id, paid.entity_id, w.id, paid.block]);
    await ownerQuery(`insert into chain_events (org_id, entity_id, wallet_id, chain_id, tx_hash, log_index, block_hash, block_number, block_at, token_contract, symbol, decimals, amount_base_units, from_address, raw)
        values ($1, $2, $3, 1, $4, 0, $5, $6, now(), $7, 'USDC', $8, $9, $10, $11)`, [paid.org_id, paid.entity_id, w.id, logTx, blockHash, paid.block, paid.contract, paid.decimals, paid.amount, paid.src, JSON.stringify(raw)]);
    await page.goto(`/control/merchant/payments?open=${encodeURIComponent(paid.order_id)}&tab=raw`);
    await expect(panel.getByTestId("chain-log").first()).toContainText(raw.data);
    await screen(page, info, "transaction panel: the chain's own log");
    if (shots) for (const theme of ["dark", "light"] as const) {
      await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
      await page.screenshot({ path: `${shots}/${info.project.name === "mobile" ? 390 : 1440}-tx-raw-log-${theme}.jpg`, type: "jpeg", quality: 80, fullPage: info.project.name === "mobile" });
    }
    // v4 M2: a matched payment says why, in facts from its own records, with its confidence
    await page.goto("/control/merchant/payments?result=matched_with_difference");
    await page.getByTestId("payment-open").first().click();
    await expect(panel.getByTestId("lineage-match")).toContainText("Amount within your tolerance · paid to the address issued for this invoice");
    if (shots) for (const theme of ["dark", "light"] as const) {
      await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
      await page.screenshot({ path: `${shots}/${info.project.name === "mobile" ? 390 : 1440}-tx-reason-${theme}.jpg`, type: "jpeg", quality: 80 });
    }
    await panel.getByRole("link", { name: "Match", exact: true }).click();
    await expect(panel.getByTestId("match-reason")).toContainText("Medium confidence. Amount within your tolerance");
    await screen(page, info, "transaction panel: why it matched");
    await page.goto("/control/merchant/payments?open=NO-SUCH-ORDER");
    await expect(panel).toContainText("Payment not found");
    await page.goto("/control/merchant/exceptions");
    await expect(page.getByTestId("exception-minirail").first()).toBeVisible();
    if (process.env.MERCHANT_SCREENSHOT_DIR) { // the PR screenshots, light and dark
      const origin = new URL(page.url()).origin;
      for (const theme of ["light", "dark"] as const) {
        await page.context().addCookies([{ name: "clearline_theme", value: theme, url: origin }]);
        await page.goto("/control/merchant/payments");
        await shot(page, info, `payments-minirail-${theme}`);
        for (const tab of ["lineage", "details", "match", "raw"]) {
          await page.goto(`/control/merchant/payments?open=BK-24823&tab=${tab}`);
          await shot(page, info, `tx-panel-${tab}-${theme}`);
        }
        await page.goto("/control/merchant/exceptions");
        await shot(page, info, `exceptions-minirail-${theme}`);
        await page.goto("/control/merchant/payments/BK-24823");
        await shot(page, info, `payment-lineage-${theme}`, info.project.name === "mobile" ? { locator: "[data-testid=tx-lineage]" } : { scrollTo: "#lineage-h" });
        await shot(page, info, `payment-rail-${theme}`, info.project.name === "mobile" ? { locator: "[data-testid=payment-rail]" } : { scrollTo: "#rail-h" });
        await shot(page, info, `payment-waterfall-${theme}`, info.project.name === "mobile" ? { locator: "[data-testid=payment-waterfall]" } : { scrollTo: "#payment-waterfall-h" });
        await page.goto(`/control/merchant/exceptions/${EXCEPTION}`);
        await shot(page, info, `exception-waterfall-${theme}`, info.project.name === "mobile" ? { locator: "[data-testid=exception-waterfall]" } : { scrollTo: "#exception-waterfall-h" });
      }
      await page.context().addCookies([{ name: "clearline_theme", value: "light", url: origin }]);
    }
  });

  await test.step("the exceptions queue: tabs, amount, selection bar, columns and filters", async () => {
    // v4 M3b (mockup 05-exceptions): status tabs, type pill, signed amount, owner, age and the suggested resolution
    await page.goto("/control/merchant/exceptions");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/^Exceptions \d+ open/);
    const exTabs = page.getByTestId("exception-tabs");
    await expect(exTabs.getByRole("link", { name: /^Open \d/ })).toHaveAttribute("aria-current", "page");
    await expect(page.getByTestId("exception-row")).toHaveCount(Number((await exTabs.getByRole("link", { name: /^Open \d/ }).innerText()).replace(/\D/g, "")));
    const exRow = page.getByTestId("exception-row").filter({ hasText: EXCEPTION });
    await expect(exRow.getByTestId("exception-amount")).toHaveText(/^-\d[\d,]*\.\d\d SGD$/);
    await expect(exRow).toContainText("Ask the customer");
    await screen(page, info, "exceptions queue");
    // the selection bar appears with a selection; Preview says what would change, and nothing is sent
    await expect(page.getByTestId("bulk-assign")).toHaveCount(0);
    await exRow.getByTestId("exception-select").check();
    const bar = page.getByTestId("bulk-assign");
    await expect(bar).toContainText("1 selected");
    // B398 (mockup 05): the selection row is the navy strip with the keys at its right, in both themes
    const strip = bar.getByTestId("bulk-bar");
    expect(await strip.evaluate((e) => getComputedStyle(e).backgroundColor), "navy selection strip").toBe("rgb(10, 31, 68)");
    await expect(strip.getByTestId("bulk-keys")).toHaveText("J/K move · A assign · E add evidence · X select · ⌘Z undo");
    if (info.project.name !== "mobile") {
      const [b, k] = await Promise.all([strip.boundingBox(), strip.getByTestId("bulk-keys").boundingBox()]);
      expect(Math.round(b!.x + b!.width - (k!.x + k!.width)), "keys at the strip's right edge").toBeLessThanOrEqual(13);
      expect(b!.height, "one line at 1440 px, as the mockup").toBeLessThan(56);
    }
    await bar.getByLabel("Assign to").selectOption({ index: 1 });
    await bar.getByRole("button", { name: "Preview" }).click();
    await expect(page.getByTestId("bulk-preview")).toContainText(EXCEPTION);
    await screen(page, info, "exceptions queue, selected");
    if (shots) await page.screenshot({ path: `${shots}/exceptions-selected-${info.project.name === "mobile" ? 390 : 1440}.png` });
    await bar.getByRole("button", { name: "Add comment" }).click();
    await expect(page.getByTestId("bulk-comment")).toContainText("Comment on 1 exception");
    await expect(page.getByTestId("bulk-comment")).toContainText("moves to Investigating");
    await screen(page, info, "exceptions queue, comment form");
    await bar.getByRole("button", { name: "Clear selection" }).click();
    await expect(bar).toHaveCount(0);
    // the clear line is one of the hidden columns: the Columns menu shows it, on screen even when the button wraps (320 px)
    const size = page.viewportSize()!;
    if (info.project.name === "mobile") await page.setViewportSize({ width: 320, height: size.height });
    // B333 (mockup 05): the queue's Columns menu sits at the right of the filter row, beside "View"
    const queue = page.getByTestId("exceptions-view-columns");
    await queue.getByRole("button", { name: "Columns" }).click();
    await queue.getByRole("checkbox", { name: "Clear line" }).check({ timeout: 15_000 });
    await page.setViewportSize(size);
    await expect(page.getByRole("region", { name: "Open exceptions table" }).getByTestId("exception-minirail").first()).toBeVisible();
    // filters keep the tab; nothing unassigned to "Me" shows everything by mistake
    await page.goto("/control/merchant/exceptions?status=all&type=none-such");
    await expect(page.getByText("No exception matches these filters.")).toBeVisible();
  });

  let hash = "";
  await test.step("propose a fix with evidence; the preparer cannot approve it", async () => {
    await page.goto(`/control/merchant/exceptions/${EXCEPTION}`);
    const attach = page.locator("div").filter({ has: page.getByRole("heading", { name: "Attach evidence", level: 3 }) }).last();
    await attach.getByLabel("Evidence description").fill("Customer paid the SGD 324.00 balance through balance link BL-24823 (fictional).");
    await attach.getByLabel("Reference (optional)").fill("BL-24823");
    await submitAndConfirm(page, () => attach.getByRole("button", { name: "Attach evidence" }).click(), /the evidence is attached/);
    hash = await propose(page, "Balance received.", 1);
    await signOut(page);
  });

  await test.step("a second person rejects version 1 with a reason; nothing is resolved", async () => {
    await signIn(page, "approver@straits-demo.example", info);
    await decide(page, info, hash, "reject", 1);
    await page.goto(`/control/merchant/exceptions/${EXCEPTION}`);
    await expect(page.getByTestId("exception-status")).not.toHaveText("Resolved");
    await signOut(page);
  });

  await test.step("the preparer sends a better version 2", async () => {
    await signIn(page, "ops@straits-demo.example", info);
    await page.goto(`/control/merchant/exceptions/${EXCEPTION}`);
    hash = await propose(page, "Balance received through link BL-24823; the order is fully paid.", 2);
    await signOut(page);
  });

  await test.step("the second person approves the exact hash of version 2; the exception is resolved", async () => {
    await signIn(page, "approver@straits-demo.example", info);
    // B263: "Awaiting a decision" Export CSV holds the waiting version 2 with its exact hash, before anyone decides it
    await nav(page, "Approvals");
    const [w] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-approvals-waiting-csv").click()]);
    expect(w.suggestedFilename()).toMatch(/^clearline-approvals-waiting-.+\.csv$/);
    const waiting = (await (await import("node:fs/promises")).readFile((await w.path())!, "utf8")).split("\r\n");
    expect(waiting[0]).toBe("prepared_utc,request,kind,subject,version,prepared_by,payment,payload_sha256,request_id");
    expect(waiting.filter((l) => l.includes(hash))).toHaveLength(1);
    await decide(page, info, hash, "approve", 2);
    await page.goto(`/control/merchant/exceptions/${EXCEPTION}`);
    await expect(page.getByTestId("exception-status")).toHaveText("Resolved");
    await page.goto("/control/merchant/exceptions?status=resolved");
    await expect(page.getByTestId("exception-row").filter({ hasText: EXCEPTION }).getByTestId("exception-queue-status")).toHaveText("Resolved");
    // B146: Approvals "Export CSV" holds both decisions, maker and checker, with the reason of each
    await nav(page, "Approvals");
    const [d] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-approvals-csv").click()]);
    expect(d.suggestedFilename()).toMatch(/^clearline-approvals-.+\.csv$/);
    const file = await (await import("node:fs/promises")).readFile((await d.path())!, "utf8");
    expect(file.split("\r\n")[0]).toBe("prepared_utc,closed_utc,request,kind,subject,version,status,prepared_by,decision,decided_by,decided_utc,reason,approval_statement,second_factor_utc,payload_sha256,request_id");
    expect(file).toContain(hash);
    expect(file).toContain("Reviewed the payload and the cited evidence (fictional).");
    expect(file).toContain("please cite it (fictional).");
    // B188: the columns a person hides on Approvals stay hidden after a reload
    const closed = page.getByRole("region", { name: "Decided and superseded requests table" });
    const by = closed.getByRole("columnheader", { name: /^Prepared by/ });
    await expect(by).toBeVisible();
    await closed.getByRole("button", { name: "Columns" }).click();
    await page.getByRole("checkbox", { name: "Prepared by" }).uncheck();
    await page.keyboard.press("Escape");
    await page.reload();
    await page.getByTestId("approval-closed-row").first().waitFor();
    await expect(by).toHaveCount(0);
    await closed.getByRole("button", { name: "Columns" }).click();
    await page.getByRole("checkbox", { name: "Prepared by" }).check();
    await page.keyboard.press("Escape");
    await expect(by).toBeVisible();
  });

  await test.step("certificate (PDF) and the signed month-end pack from the Close cockpit", async () => {
    await page.goto(`/control/merchant/month-end?entity=${ENTITY}&month=${MONTH}`);
    const cert = page.getByTestId("generate-certificate");
    const pdf = await download(page, () => cert.getByRole("link", { name: "Generate the certificate (PDF)" }).click());
    expect(pdf.bytes.subarray(0, 5).toString()).toBe("%PDF-");
    const signed = await download(page, () => page.getByTestId("month-end-signed").click());
    expect(signed.bytes.subarray(0, 2).toString()).toBe("PK"); // a ZIP
    // B159: "Export CSV" of Open exceptions by type holds the table's rows, in its order, for this entity and month
    const typeRows = page.getByTestId("exceptions-by-type").locator("tbody tr");
    const labels = await typeRows.locator("th").allInnerTexts();
    expect(labels.length).toBeGreaterThan(0);
    const types = await download(page, () => page.getByTestId("export-close-types-csv").click());
    expect(types.name).toMatch(new RegExp(`^clearline-open-exceptions-by-type-.+-${ENTITY}-${MONTH}\\.csv$`));
    const typeLines = types.bytes.toString("utf8").trimEnd().split("\r\n");
    expect(typeLines[0]).toBe("entity,month,type,currency,open,amount_to_explain,without_known_value,owners,exceptions,oldest_opened_at");
    expect(typeLines.slice(1).map((l) => l.split(",")[2])).toEqual(labels.map((l) => l.trim()));
    // B266: "Export CSV" of Net movement by account holds one line per row of that table, when the month has proposals
    const netRows = page.getByRole("region", { name: "Net movement by account table" }).locator("tbody tr");
    if (await netRows.count()) {
      const net = await download(page, () => page.getByTestId("export-net-movement-csv").click());
      expect(net.name).toMatch(new RegExp(`^clearline-net-movement-by-account-.+-${ENTITY}-${MONTH}\\.csv$`));
      const netLines = net.bytes.toString("utf8").trimEnd().split("\r\n");
      expect(netLines[0]).toBe("entity,month,account_code,account,currency,net_debit_positive");
      expect(netLines).toHaveLength((await netRows.count()) + 1);
    } else await expect(page.getByTestId("export-net-movement-csv")).toHaveCount(0);
    for (const theme of ["light", "dark"] as const) {
      await page.evaluate((th) => { document.documentElement.dataset.theme = th; }, theme);
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
      await expectNoAxeViolations(page, `close cockpit with Export CSV of exceptions by type, ${theme} (${info.project.name})`);
      if (process.env.MERCHANT_SCREENSHOT_DIR) await page.getByTestId("close-cockpit").screenshot({ path: `${process.env.MERCHANT_SCREENSHOT_DIR}/${info.project.name === "mobile" ? 390 : 1440}-close-types-export-${theme}.jpg`, type: "jpeg", quality: 80 });
    }
    await screen(page, info, "close cockpit after the fix");
  });

  await test.step("export: the matched payments as CSV", async () => {
    await page.goto(`/control/merchant/exceptions?entity=${ENTITY}`);
    const csv = await download(page, () => page.getByTestId("export-matched-csv").click());
    expect(csv.name).toMatch(/\.csv$/);
    expect(csv.bytes.toString("utf8").split("\n")[0]).toContain(",");
  });

  await test.step("v4 M3b: Export CSV on Exceptions gives the tab on screen", async () => {
    await page.goto("/control/merchant/exceptions?status=resolved");
    const shown = await page.getByTestId("exception-row").count();
    const file = await download(page, () => page.getByTestId("export-exceptions-csv").click());
    expect(file.name).toMatch(/^clearline-exceptions-resolved-.*\.csv$/);
    const lines = file.bytes.toString("utf8").trimEnd().split("\r\n");
    expect(lines.length - 1).toBe(shown);
    for (const l of lines.slice(1)) expect(l).toContain(",Resolved,");
  });

  await test.step("v4 M3b (B160): a payment's Audit history gives Export CSV with the table's rows", async () => {
    await page.goto("/control/merchant/payments/BK-24823");
    const table = page.getByRole("region", { name: "Audit history table" });
    await table.getByRole("row").nth(1).waitFor(); // past the loading skeleton
    const shown = await table.getByRole("row").count() - 1;
    const file = await download(page, () => page.getByTestId("export-payment-audit-csv").click());
    expect(file.name).toMatch(/^clearline-payment-audit-.*-BK-24823\.csv$/);
    const lines = file.bytes.toString("utf8").trimEnd().split("\r\n");
    expect(lines[0]).toBe("payment,seq,at_utc,who,action,what");
    expect(lines.length - 1).toBe(shown);
    for (const l of lines.slice(1)) expect(l.startsWith("BK-24823,")).toBe(true);
    await expectNoAxeViolations(page, "payment audit history");
    await expectNoOverflow(page, "payment audit history");
    if (process.env.MERCHANT_SCREENSHOT_DIR) {
      const origin = new URL(page.url()).origin;
      for (const theme of ["dark", "light"] as const) {
        await page.context().addCookies([{ name: "clearline_theme", value: theme, url: origin }]);
        await page.reload();
        await shot(page, info, `payment-audit-${theme}`, { scrollTo: "#audit" });
      }
      await page.context().addCookies([{ name: "clearline_theme", value: "light", url: origin }]);
    }
  });

  await test.step("v4 M3b (B259): a payment's Differences give Export CSV with the table's rows", async () => {
    await page.goto("/control/merchant/payments/BK-24823");
    const table = page.getByRole("region", { name: "Differences table" });
    await table.getByRole("row").nth(1).waitFor();
    const shown = await page.getByTestId("difference-row").count();
    const file = await download(page, () => page.getByTestId("export-payment-differences-csv").click());
    expect(file.name).toMatch(/^clearline-payment-differences-.*-BK-24823\.csv$/);
    const lines = file.bytes.toString("utf8").trimEnd().split("\r\n");
    expect(lines[0]).toBe("payment,difference,type,amount_minor,currency,fiat_value_status,rule,reason");
    expect(lines.length - 1).toBe(shown);
    for (const l of lines.slice(1)) expect(l.startsWith("BK-24823,")).toBe(true);
    await expectNoAxeViolations(page, "payment differences");
    await expectNoOverflow(page, "payment differences");
    if (process.env.MERCHANT_SCREENSHOT_DIR) {
      const origin = new URL(page.url()).origin;
      for (const theme of ["dark", "light"] as const) {
        await page.context().addCookies([{ name: "clearline_theme", value: theme, url: origin }]);
        await page.reload();
        await shot(page, info, `payment-differences-${theme}`, { scrollTo: "#diffs" });
      }
      await page.context().addCookies([{ name: "clearline_theme", value: "light", url: origin }]);
    }
  });

  await test.step("v4 M3b (B164): the Daily report gives Export CSV with the Per entity table's rows", async () => {
    await page.goto("/control/merchant");
    const table = page.getByRole("region", { name: "Per entity table" });
    await table.getByRole("row").nth(1).waitFor();
    const shown = await table.getByRole("row").count() - 1;
    const file = await download(page, () => page.getByTestId("export-daily-report-csv").click());
    expect(file.name).toMatch(/^clearline-daily-report-.*-\d{4}-\d{2}-\d{2}\.csv$/);
    const lines = file.bytes.toString("utf8").trimEnd().split("\r\n");
    expect(lines[0]).toBe("date,entity_id,entity,merchant_day_timezone,payments,settlements,settlements_tied,settlements_settled,open_exceptions,writeoffs_awaiting_approval");
    expect(lines.length - 1).toBe(shown);
    await expectNoAxeViolations(page, "daily report");
    await expectNoOverflow(page, "daily report");
    if (process.env.MERCHANT_SCREENSHOT_DIR) {
      const origin = new URL(page.url()).origin;
      for (const theme of ["dark", "light"] as const) {
        await page.context().addCookies([{ name: "clearline_theme", value: theme, url: origin }]);
        await page.reload();
        await shot(page, info, `daily-report-${theme}`, { scrollTo: "#per-entity" });
      }
      await page.context().addCookies([{ name: "clearline_theme", value: "light", url: origin }]);
    }
  });

  await test.step("v4 M3b: Export CSV on Transactions gives the filtered list (approver may export)", async () => {
    await page.goto("/control/merchant/payments?result=exception");
    const shown = await page.getByTestId("payment-row").count();
    const file = await download(page, () => page.getByTestId("transactions-export-csv").click());
    expect(file.name).toMatch(/^clearline-transactions-.*\.csv$/);
    const lines = file.bytes.toString("utf8").trimEnd().split("\r\n");
    expect(lines[0]).toMatch(/^order_id,entity,status,finality,networks,tx_hashes,/);
    expect(lines.length - 1).toBe(shown); // fewer than one page of exceptions in the seed, so every row is on screen
    for (const l of lines.slice(1)) expect(l).toContain(",Exception,");
    // v4 M3b toolbar: Chain + Token in one row, the rest behind "+ Filter", active filters as removable chips; the tab stays
    await page.goto("/control/merchant/payments?result=exception");
    await showFilters(page); // B364: on a phone the pills fold behind "Filters"
    const bar = page.getByRole("search", { name: "Filter payments" });
    await bar.getByLabel("Chain", { exact: true }).selectOption("tron");
    await bar.getByRole("button", { name: "Apply filters" }).click();
    await expect(page).toHaveURL(/network=tron/);
    await expect(page).toHaveURL(/result=exception/);
    const chips = page.getByTestId("tx-filter-chips");
    await expect(chips).toContainText("Chain: TRON");
    await screen(page, info, "transactions toolbar with a chip");
    if (shots) {
      const origin = new URL(page.url()).origin;
      const w = info.project.name === "mobile" ? 390 : 1440;
      await page.getByTestId("tx-more-filters").locator("summary").click();
      for (const theme of ["dark", "light"] as const) {
        await page.context().addCookies([{ name: "clearline_theme", value: theme, url: origin }]);
        await page.reload();
        await showFilters(page);
        await page.getByTestId("tx-more-filters").locator("summary").click();
        await page.screenshot({ path: `${shots}/transactions-toolbar-${w}-${theme}.png` });
      }
      await page.context().clearCookies({ name: "clearline_theme" });
      await page.reload(); // closes the "+ Filter" popover, which sits over the chip row while open
    }
    await chips.getByRole("link", { name: "Remove filter Chain: TRON" }).click();
    await expect(page).not.toHaveURL(/network=/);
    await expect(page).toHaveURL(/result=exception/);
    await expect(page.getByTestId("tx-filter-chips")).toHaveCount(0);
    // v4 M3b Time column: received time in the entity's local time, the offset in the header when the rows share one
    await page.goto("/control/merchant/payments");
    await expect(page.getByRole("columnheader", { name: /^Time/ })).toBeVisible();
    const firstTime = page.getByTestId("payment-time").first();
    await expect(firstTime).toHaveText(/^\d{1,2} [A-Z][a-z]{2} \d{2}:\d{2}:\d{2}$/);
    await expect(firstTime).toHaveAttribute("title", /UTC/);
    if (shots) {
      const w = info.project.name === "mobile" ? 390 : 1440;
      const origin = new URL(page.url()).origin;
      for (const theme of ["dark", "light"] as const) {
        await page.context().addCookies([{ name: "clearline_theme", value: theme, url: origin }]);
        await page.reload();
        await page.getByTestId("payment-time").first().waitFor(); // past the loading skeleton
        await page.screenshot({ path: `${shots}/transactions-time-${w}-${theme}.png` });
      }
      await page.context().clearCookies({ name: "clearline_theme" });
    }
    await page.goto("/control/merchant/payments?result=exception");
    await showFilters(page);
    // v4 M3b Wallet and date pills: a range before any payment leaves nothing; the chip names the range and removes both ends
    await page.getByTestId("tx-dates").locator("summary").click();
    await bar.getByLabel("Received from").fill("2001-01-01");
    await bar.getByLabel("Received to").fill("2001-01-31");
    await bar.getByRole("button", { name: "Apply filters" }).click();
    await expect(page).toHaveURL(/dateFrom=2001-01-01/);
    await expect(page.getByTestId("tx-filter-chips")).toContainText("Dates: 1 Jan – 31 Jan");
    await showFilters(page);
    await expect(page.getByTestId("tx-dates").locator("summary")).toHaveText("1 Jan – 31 Jan");
    await expect(page.getByTestId("transactions-count")).toHaveText("0");
    if (shots) { // the v4 PR screenshots: the date pill open over its chip, dark (default) and light
      const w = info.project.name === "mobile" ? 390 : 1440;
      const origin = new URL(page.url()).origin;
      for (const theme of ["dark", "light"] as const) {
        await page.context().addCookies([{ name: "clearline_theme", value: theme, url: origin }]);
        await page.reload();
        await showFilters(page);
        await page.getByTestId("tx-dates").locator("summary").click();
        await page.screenshot({ path: `${shots}/transactions-wallet-dates-${w}-${theme}.png` });
      }
      await page.context().clearCookies({ name: "clearline_theme" });
      await page.reload();
    }
    await page.getByTestId("tx-filter-chips").getByRole("link", { name: "Remove filter Dates: 1 Jan – 31 Jan" }).click();
    await expect(page).not.toHaveURL(/date(From|To)=/);
    await expect(page).toHaveURL(/result=exception/);
    await showFilters(page);
    const walletOpts = await bar.getByTestId("tx-wallet").locator("option").allTextContents();
    if (walletOpts.length > 1) { // the seed's receiving wallets, by name
      await bar.getByTestId("tx-wallet").selectOption({ index: 1 });
      await bar.getByRole("button", { name: "Apply filters" }).click();
      await expect(page).toHaveURL(/wallet=/);
      await expect(page.getByTestId("tx-filter-chips")).toContainText(`Wallet: ${walletOpts[1]}`);
      await page.goto("/control/merchant/payments?result=exception");
    }
    // B225 (mockup 02 "Run matching"): beside Export CSV, to the Runs page where the run starts with its progress
    // the approver may export but not run, so only Export CSV shows; Payment Operations sees both
    await page.goto("/control/merchant/payments");
    await expect(page.getByTestId("transactions-export-csv")).toBeVisible();
    await expect(page.getByTestId("transactions-run-matching")).toHaveCount(0);
    await signOut(page);
    await signIn(page, "ops@straits-demo.example", info);
    await page.goto("/control/merchant/payments");
    // B226 (mockup 02 footer): the rows shown and what the amounts are, under the list
    await expect(page.getByTestId("payments-pager")).toContainText(/^Showing 1–\d+ of \d+ · amounts in token units · USD equivalent at a recorded rate/);
    if (shots) {
      const w = info.project.name === "mobile" ? 390 : 1440;
      for (const theme of ["dark", "light"] as const) {
        await page.context().addCookies([{ name: "clearline_theme", value: theme, url: new URL(page.url()).origin }]);
        await page.goto("/control/merchant/payments");
        await page.getByTestId("payments-footer").scrollIntoViewIfNeeded();
        await expectNoOverflow(page, `Transactions footer (${theme})`);
        await page.screenshot({ path: `${shots}/transactions-footer-${w}-${theme}.png` });
      }
      await page.context().addCookies([{ name: "clearline_theme", value: "dark", url: new URL(page.url()).origin }]);
    }
    await page.getByTestId("transactions-run-matching").click();
    await expect(page).toHaveURL(/\/control\/merchant\/runs#(sch-|schedule-h)/); // the seed has several entities
    await expect(page.getByRole("button", { name: /Run reconciliation for/ }).first()).toBeVisible();
    if (shots) { // the v4 PR screenshots of the title row with Export CSV and Run matching, dark (default) and light
      const origin = new URL(page.url()).origin;
      const w = info.project.name === "mobile" ? 390 : 1440;
      for (const theme of ["dark", "light"] as const) {
        await page.context().addCookies([{ name: "clearline_theme", value: theme, url: origin }]);
        await page.goto("/control/merchant/payments");
        await expect(page.getByTestId("transactions-run-matching")).toBeVisible();
        await expectNoOverflow(page, `Transactions with Run matching (${theme})`);
        await page.screenshot({ path: `${shots}/transactions-run-matching-${w}-${theme}.png` });
      }
    }
    await signOut(page);
    await signIn(page, "approver@straits-demo.example", info);
    await page.goto("/control/merchant/payments?result=exception");
    if (shots) { // the v4 PR screenshots of the title row with Export CSV, dark (default) and light
      const origin = new URL(page.url()).origin;
      const w = info.project.name === "mobile" ? 390 : 1440;
      for (const theme of ["dark", "light"] as const) {
        await page.context().addCookies([{ name: "clearline_theme", value: theme, url: origin }]);
        await page.goto("/control/merchant/payments");
        await expect(page.getByTestId("transactions-export-csv")).toBeVisible();
        await page.screenshot({ path: `${shots}/transactions-export-${w}-${theme}.png` });
      }
    }
  });
});
