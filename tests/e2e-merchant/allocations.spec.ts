import { expect, test } from "@playwright/test";
import { api, expectNoAxeViolations, expectNoOverflow, shot, signIn, signOut } from "./helpers";
import { ownerQuery, resetMerchantDatabase } from "./db";

/* B3: split payments on the payment page. Payment Operations splits a payment Clearline read on chain across two
   invoices (the suggestion, or by hand); an Approver confirms each part; the other invoice's page shows what is left.
   Fictional sample data. */

test("Payment Operations proposes a split; an Approver confirms it; both invoices show it", async ({ page }, info) => {
  test.setTimeout(240_000);
  await resetMerchantDatabase();
  await signIn(page, "ops@straits-demo.example", info);
  expect((await api(page, "POST", "/api/control/merchant/reconcile", { entityId: "ENT-SG-01" })).status()).toBe(200);
  // the sample's chain facts are recorded fixtures; splits need a transfer Clearline read itself, so one recorded
  // transfer is also stored as read by Clearline's chain client (fictional host), as a live read would store it
  const rows = await ownerQuery<{ order_id: string; amount_base_units: string; decimals: number; tx_hash: string; log_index: number }>(
    `select r.order_id, c.amount_base_units::text, c.decimals, c.tx_hash, c.log_index from match_records r
       join invoices i on i.org_id = r.org_id and i.order_id = r.order_id
       join chain_transfers c on c.org_id = r.org_id and c.finalised
         and c.tx_hash = (r.chain -> 'transfers' -> 0 ->> 'txHash') and c.log_index = (r.chain -> 'transfers' -> 0 ->> 'logIndex')::int
      where i.entity_id = 'ENT-SG-01' and i.amount_minor is not null order by r.order_id limit 1`);
  await ownerQuery(`insert into chain_transfers select (jsonb_populate_record(null::chain_transfers, to_jsonb(c) || jsonb_build_object('source', 'chain_client', 'evidence_source', 'live',
      'evidence_host', 'tron-a.example.invalid', 'evidence_endpoint', 'getTransactionInfoById', 'fetched_at', now(), 'block_hash', 'fict_block_hash'))).*
    from chain_transfers c where c.tx_hash = $1 and c.log_index = $2 and c.source <> 'chain_client' limit 1 on conflict do nothing`, [rows[0]?.tx_hash, rows[0]?.log_index]);
  expect(rows.length).toBe(1);
  const [{ order_id: A, amount_base_units: units, decimals: dec }] = rows;
  const [{ order_id: B }] = await ownerQuery<{ order_id: string }>(`select order_id from invoices where entity_id = 'ENT-SG-01' and order_id <> $1 and amount_minor is not null order by order_id limit 1`, [A]);

  await page.goto(`/control/merchant/payments/${encodeURIComponent(A)}`);
  const section = page.getByTestId("allocations");
  await expect(section.getByTestId("allocation-suggestion")).toBeVisible();
  const editor = section.getByTestId("allocation-editor");
  // by hand: half of the payment to each invoice; what each half settles, in the invoice's currency
  const half = (BigInt(units) / 2n).toString();
  const rowsNow = await editor.locator('[data-testid^="allocation-row-"]').count();
  for (let i = rowsNow - 1; i > 0; i--) await editor.getByRole("button", { name: `Remove row ${i + 1}` }).click();
  await editor.getByRole("button", { name: "Add an invoice" }).click();
  const asDecimal = (v: string) => { const p = v.padStart(dec + 1, "0"); return `${p.slice(0, -dec)}.${p.slice(-dec)}`; };
  await editor.getByLabel("Invoice, row 1").fill(A);
  await editor.getByLabel(/from this payment, row 1/).fill(asDecimal(half));
  await editor.getByLabel(/it settles, row 1/).fill("100.00");
  await editor.getByLabel("Invoice, row 2").fill(B);
  await editor.getByLabel(/from this payment, row 2/).fill(asDecimal((BigInt(units) - BigInt(half)).toString()));
  await editor.getByLabel(/it settles, row 2/).fill("50.00");
  await editor.getByLabel("Why this split (kept in the audit log)").fill("The customer paid two invoices at once (fictional)");
  await expectNoAxeViolations(page, "split editor");
  await expectNoOverflow(page, "split editor");
  await section.scrollIntoViewIfNeeded();
  await shot(page, info, "b3-split-editor", { locator: "[data-testid=allocations]" });
  await editor.getByRole("button", { name: "Propose this split" }).click();
  await expect(editor).toContainText(`split across ${A}, ${B}. Nothing is settled until an Approver confirms each part.`);
  await page.reload();
  await expect(page.getByTestId(`allocation-${B}`)).toContainText("waiting for an Approver");
  await expect(page.getByTestId(`allocation-${B}`)).not.toContainText("from a suggestion"); // typed by hand
  await expect(page.getByTestId(`allocation-${B}`)).toContainText("You proposed it; another person confirms it.");
  await expect(page.getByTestId(`allocation-${B}`).getByRole("button", { name: /^Confirm/ })).toHaveCount(0);

  await signOut(page);
  await signIn(page, "approver@straits-demo.example", info);
  await page.goto(`/control/merchant/payments/${encodeURIComponent(A)}`);
  await page.getByTestId(`allocation-${B}`).getByRole("button", { name: `Confirm ${B}'s part` }).click();
  // the page reloads from the database once the server has confirmed it
  await expect(page.getByTestId(`allocation-${B}`)).toContainText(/Confirmed \d{4}-\d{2}-\d{2}/);
  await expect(page.getByTestId(`allocation-${B}`).getByRole("button", { name: /^Confirm/ })).toHaveCount(0);
  await page.goto(`/control/merchant/payments/${encodeURIComponent(B)}`);
  await expect(page.getByTestId("allocation-remaining")).toContainText("Confirmed parts settle SGD 50.00 of this invoice");
  await expect(page.getByTestId(`allocation-${B}`)).toContainText("Confirmed");
  await expectNoAxeViolations(page, "invoice settled in part by a split");
  await page.getByTestId("allocations").scrollIntoViewIfNeeded();
  await shot(page, info, "b3-invoice-remaining", { locator: "[data-testid=allocations]" });
});
