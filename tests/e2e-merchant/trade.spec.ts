import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, nav, signIn, signOut } from "./helpers";
import { resetMerchantDatabase, ownerQuery } from "./db";

/*
 * v1/ledger-grade part 6 (runs only with CLEARLINE_TRADE_FINANCE=1, in the server and in the suite): trade cases list →
 * the planted Wool World case → the examiner accepts one possible discrepancy and rejects another. Finance (who
 * uploaded the documents) sees no decision form. Fictional data only.
 */
test.describe("trade finance (CLEARLINE_TRADE_FINANCE=1)", () => {
  test.skip(process.env.CLEARLINE_TRADE_FINANCE !== "1", "the trade finance module is off");

  test("list → detail → the examiner accepts one finding and rejects another", async ({ page }, info) => {
    test.skip(info.project.name !== "desktop", "one journey");
    await resetMerchantDatabase();
    await signIn(page, "finance@straits-demo.example", info);
    await nav(page, "Trade cases");
    await expect(page.getByRole("heading", { level: 1, name: "Trade cases" })).toBeVisible();
    const row = page.getByTestId("trade-case-WW-2026-0471");
    await expect(row).toContainText("100,000.00 USD");
    await expect(row).toContainText("3 open of 3");
    await expect(page.getByTestId("trade-case-WW-2026-0471-C")).toContainText("0");
    // B190: the table's "Export CSV" downloads the same cases, newest first
    const download = page.waitForEvent("download");
    await page.getByTestId("export-trade-cases-csv").click();
    const csv = readFileSync((await (await download).path())!, "utf8").trimEnd().split("\r\n");
    expect(csv[0]).toMatch(/^reference,title,exporter,importer,/);
    expect(csv.slice(1).map((l) => l.split(",")[0]).sort()).toEqual(["WW-2026-0471", "WW-2026-0471-C"]);
    await row.getByRole("link", { name: "WW-2026-0471" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Trade case WW-2026-0471" })).toBeVisible();
    for (const code of ["LATE_SHIPMENT", "INVOICE_OVER_TOLERANCE", "PORT_OF_DISCHARGE_MISMATCH"]) await expect(page.getByTestId(`finding-${code}`)).toBeVisible();
    await expect(page.getByTestId("finding-LATE_SHIPMENT")).toContainText("2026-11-18");
    await expect(page.getByTestId("finding-PORT_OF_DISCHARGE_MISMATCH")).toContainText("Port Klang");
    await expect(page.getByRole("button", { name: "Accept finding" })).toHaveCount(0);
    // B265: no record is linked to this seeded case yet, so its Payments section offers no "Export CSV"
    await expect(page.getByText("No payment records linked yet.")).toBeVisible();
    await expect(page.getByTestId("export-trade-payments-csv")).toHaveCount(0);
    // each version's hash is shown with a copy button
    await expect(page.getByTestId("trade-doc-bill_of_lading").getByRole("button", { name: /Copy the SHA-256 of Bill of lading version 2/ })).toBeVisible();
    await expectNoAxeViolations(page, "trade case (finance)");
    await signOut(page);

    await signIn(page, "approver@straits-demo.example", info);
    await page.goto("/control/merchant/trade/WW-2026-0471");
    const late = page.getByTestId("decide-LATE_SHIPMENT");
    await late.getByLabel("Reason").fill("Shipped on board 18 Nov 2026, after the latest shipment date (fictional).");
    await late.getByRole("button", { name: "Accept finding" }).click();
    await expect(page.getByTestId("decision-LATE_SHIPMENT")).toContainText("Accepted as a discrepancy");
    const port = page.getByTestId("decide-PORT_OF_DISCHARGE_MISMATCH");
    await port.getByLabel("Reason").fill("An amendment allows discharge at Port Klang (fictional).");
    await port.getByRole("button", { name: "Reject finding" }).click();
    await expect(page.getByTestId("decision-PORT_OF_DISCHARGE_MISMATCH")).toContainText("Rejected: not a discrepancy");
    await expect(page.getByTestId("decide-INVOICE_OVER_TOLERANCE")).toBeVisible();
    await expect(page.getByTestId("trade-timeline")).toContainText("Accepted possible discrepancy LATE_SHIPMENT");
    await expectNoAxeViolations(page, "trade case (examiner)");
    const audit = await ownerQuery<{ action: string }>("select action from audit_events where action in ('trade_finding_accepted', 'trade_finding_rejected') order by seq");
    expect(audit.map((a) => a.action)).toEqual(["trade_finding_accepted", "trade_finding_rejected"]);
    await signOut(page);
  });
});
