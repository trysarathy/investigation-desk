import { expect, test } from "@playwright/test";
import { api, download, expectNoAxeViolations, expectNoOverflow, settled, signIn, signOut } from "./helpers";
import { MERCHANT_E2E } from "./env";
import { reconciledDemo } from "./setup";

/*
 * v4 Overview (mockup 01-overview): KPI strip, received by chain, exceptions by type; axe 0 and no horizontal overflow,
 * light and dark. CLEARLINE_SHELL_SHOTS=<dir> saves the PR screenshots.
 */
const shots = process.env.CLEARLINE_SHELL_SHOTS;

test("the v4 overview: five KPI cells, received by chain, exceptions by type, light and dark", async ({ page }, info) => {
  test.setTimeout(300_000);
  await reconciledDemo(page, info);
  await signIn(page, "admin@straits-demo.example", info);
  for (const theme of ["dark", "light"] as const) {
    await page.context().addCookies([{ name: "clearline_theme", value: theme, url: MERCHANT_E2E.origin }]);
    await page.goto("/control/merchant/overview");
    await settled(page);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Overview");
    await expect(page.getByTestId("overview-kpis").getByRole("listitem")).toHaveCount(5);
    await expect(page.getByTestId("kpi-matched")).toContainText(/\d+(\.\d)?%|–/);
    // B232 (mockup 01): the thin bar under Matched; its segments add up to the whole width
    const bar = page.getByTestId("kpi-matched-bar");
    if (await bar.count()) {
      await expect(bar).toHaveAttribute("aria-hidden", "true");
      await expect(bar).toHaveAttribute("title", /\d[\d,]* (matched by the system|approved by a person|missing data|open)/);
      const widths = await bar.locator("[data-segment]").evaluateAll((els) => els.map((e) => parseFloat((e as HTMLElement).style.width)));
      expect(widths.reduce((a, w) => a + w, 0)).toBeCloseTo(100, 5);
    }
    // B233 (mockup 01 "61,905.00 USD · oldest 9 days"): the unreconciled invoices' value and the oldest one's age
    await expect(page.getByTestId("kpi-unreconciled")).toContainText(/invoiced · oldest \d[\d,]* days?|no known value|nothing left to reconcile/);
    await expect(page.getByTestId("kpi-accounting")).toContainText(/Preview only|Posting on/);
    await expect(page.getByTestId("received-chart")).toBeAttached();
    await expect(page.getByTestId("received-days")).toContainText(/^1 [A-Z][a-z]{2}6 /); // B220: every fifth day under the bars
    const scale = page.getByTestId("received-scale"); // B220: present once the month has a transfer, starting at 0
    if (await scale.count()) await expect(scale.locator("span").first()).toHaveText("0");
    await expect(page.getByTestId("overview-exceptions").or(page.getByTestId("overview-no-exceptions"))).toBeVisible();
    await expect(page.getByTestId("overview-connectors").getByRole("row")).not.toHaveCount(0);
    await expect(page.getByTestId("connector-provider")).toBeVisible();
    // B221 (mockup 01): chain rows start with their letter mark, file rows do not
    await expect(page.getByTestId("overview-connectors").getByTestId("chain-badge").first()).toBeVisible();
    await expect(page.getByTestId("connector-provider").getByTestId("chain-badge")).toHaveCount(0);
    // B415 (mockup 01 Status "● Synced"): every connector status is a dot and a short word, the time or date in its title,
    // so the Connectors table fits its card at 1440 px ("Read 2026-12-08 01:00 UTC" pushed it sideways)
    const chips = page.locator('[data-testid^="connector-"][data-testid$="-status"]');
    expect(await chips.count(), "each connector has a status chip").toBeGreaterThan(0);
    const shown = await chips.evaluateAll((els) => els.map((el) => Array.from(el.childNodes).filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join("")));
    for (const t of shown) expect(t, "the chip itself shows no read time or file date").not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(await chips.evaluateAll((els) => els.filter((el) => !el.querySelector("span[aria-hidden]")).length), "every status chip has its dot").toBe(0);
    if (info.project.name !== "mobile") {
      const conBox = page.getByRole("region", { name: "Connectors table, scrolls sideways" });
      expect(await conBox.evaluate((el) => el.scrollWidth - el.clientWidth), "the Connectors table needs no sideways scroll at 1440 px").toBeLessThanOrEqual(0);
    }
    await expect(page.getByTestId("audit-verified")).toContainText("Audit log verified"); // admin may export evidence; fresh e2e chain is intact
    await expect(page.getByTestId("overview-report")).toHaveAttribute("href", /\/control\/merchant\/month-end\?entity=.+&month=\d{4}-\d{2}$/);
    await expectNoAxeViolations(page, `overview ${theme}`);
    await expectNoOverflow(page, `overview ${theme}`);
    if (shots) await page.screenshot({ path: `${shots}/overview-${info.project.name === "mobile" ? 390 : 1440}-${theme}.png`, fullPage: info.project.name !== "mobile" });
  }
  // B203: a chain with no listed wallet (the e2e company lists none) is not a bare dash: it links the deposit addresses
  const deposits = page.locator('[data-testid^="connector-"][data-testid$="-deposits"]').first();
  await expect(deposits).toHaveText(/^\d[\d,]* deposit address(es)?$/);
  await deposits.click();
  await expect(page.getByTestId("wallet-tab-deposit")).toHaveAttribute("aria-current", "page");
  await page.goto("/control/merchant/overview");
  await settled(page);
  // B347 (mockup 01: each card's table starts right under its title row): "Export CSV" sits on that title row, the
  // heading's name stays the card's title, and the table follows with no row in between (fails on the old build)
  for (const [heading, title, link, table] of [["#con-h", "Connectors", "export-overview-connectors-csv", "overview-connectors"], ["#ebt-h", "Exceptions by type", "export-overview-exceptions-csv", "overview-exceptions"]] as const) {
    if (!(await page.getByTestId(link).count())) continue; // no open exception type: no file to link
    await expect(page.locator(heading)).toHaveText(title);
    const hb = await page.locator(heading).locator("xpath=..").boundingBox(), ab = await page.getByTestId(link).boundingBox(), tb = await page.getByTestId(table).boundingBox();
    expect(ab!.y + ab!.height, `${title}: Export CSV is inside the title row`).toBeLessThanOrEqual(hb!.y + hb!.height + 0.5);
    expect(tb!.y - (hb!.y + hb!.height), `${title}: the table starts right under the title row`).toBeLessThanOrEqual(2);
  }
  // v4 M3b (B165): the Connectors table's Export CSV gives the table's rows
  const shown = await page.getByTestId("overview-connectors").locator("tbody tr").count();
  const href = await page.getByTestId("export-overview-connectors-csv").getAttribute("href");
  const file = await download(page, () => page.getByTestId("export-overview-connectors-csv").click());
  expect(file.name).toMatch(/^clearline-connectors-.+-\d{4}-\d{2}\.csv$/);
  const lines = file.bytes.toString("utf8").trimEnd().split("\r\n");
  expect(lines[0]).toBe("entity_id,month,source,type,wallets,last_block_or_file,lag,confirmation_depth,events_in_month,status");
  expect(lines.length - 1).toBe(shown);
  // v4 M3b (B168): Exceptions by type links the Close screen's file for the same entity and month, one row per type
  const types = await page.getByTestId("overview-exceptions").locator("tbody tr").count();
  if (types > 0) {
    const ebt = await page.getByTestId("export-overview-exceptions-csv").getAttribute("href");
    expect(ebt).toMatch(/^\/api\/control\/merchant\/exports\/close-types\?entity=.+&month=\d{4}-\d{2}$/);
    const f2 = await download(page, () => page.getByTestId("export-overview-exceptions-csv").click());
    const l2 = f2.bytes.toString("utf8").trimEnd().split("\r\n");
    expect(l2[0]).toBe("entity,month,type,currency,open,amount_to_explain,without_known_value,owners,exceptions,oldest_opened_at");
    expect(l2.length - 1).toBe(types);
  }
  await signOut(page);
  // Payment Operations cannot export: no button, and the server refuses the link too
  await signIn(page, "ops@straits-demo.example", info);
  await page.goto("/control/merchant/overview");
  await expect(page.getByTestId("overview-connectors")).toBeVisible();
  await expect(page.getByTestId("export-overview-connectors-csv")).toHaveCount(0);
  await expect(page.getByTestId("export-overview-exceptions-csv")).toHaveCount(0);
  expect((await api(page, "GET", href!)).status()).toBe(403);
  await signOut(page);
});

test("B222: each mockup page names where it sits, as the mockups do", async ({ page }, info) => {
  test.setTimeout(180_000);
  await signIn(page, "admin@straits-demo.example", info);
  for (const [path, crumb] of [["/control/merchant/overview", "Workspace"], ["/control/merchant/payments", "Workspace / Transactions"], ["/control/merchant/reconciliation", "Workspace / Reconciliation"],
    ["/control/merchant/exceptions", "Workspace / Exceptions"], ["/control/merchant/wallets", "Setup / Wallets"], ["/control/merchant/developers", "Setup / Developers"], ["/control/merchant/settings", "Setup / Settings"]] as const) {
    await page.goto(path);
    await settled(page);
    await expect(page.locator("main").getByText(crumb, { exact: true }).first(), path).toBeVisible();
  }
});
