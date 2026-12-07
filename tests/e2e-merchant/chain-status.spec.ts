import { expect, test } from "@playwright/test";
import { api, expectNoAxeViolations, expectNoOverflow, shot, signIn } from "./helpers";
import { ownerQuery, resetMerchantDatabase } from "./db";

/* A4: a payment whose chain read timed out. The runs page says, per entity, which payments wait for chain data and
   why in plain English, with a Re-check chain button; the payment page says the same under the technical reason.
   The timeout is written into the test database (the sample's recorded chain always answers). */

test("runs and payment pages explain a chain read that could not be done, with Re-check chain", async ({ page }, info) => {
  test.setTimeout(180_000);
  await resetMerchantDatabase();
  await signIn(page, "ops@straits-demo.example", info);
  expect((await api(page, "POST", "/api/control/merchant/reconcile", { entityId: "ENT-SG-01" })).status()).toBe(200);
  const [o] = await ownerQuery<{ org_id: string; order_id: string }>(
    `select r.org_id, r.order_id from match_records r join invoices i on i.org_id = r.org_id and i.order_id = r.order_id where i.entity_id = 'ENT-SG-01' order by r.order_id limit 1`);
  await ownerQuery(`update match_records set decision = 'exception', deciding_step = 1, rule_id = 'M1.chain.unavailable' where org_id = $1 and order_id = $2`, [o.org_id, o.order_id]);
  await ownerQuery(`insert into recon_exceptions (org_id, id, order_id, owner_role, reason, next_step, status, opened_at, entity_id) values ($1, $2, $3, 'Payment Operations', $4, $5, 'open', now(), 'ENT-SG-01')`,
    [o.org_id, `EX-${o.order_id}-a4`, o.order_id, "Chain data unavailable for one tron read (live (tron-a.example.invalid), 2026-12-01T00:00:00.000Z): chain unavailable — retried next run (the read took longer than 8 s). Nothing is treated as received or missing.", "Clearline retries on the next run."]);

  await page.goto("/control/merchant/runs");
  const panel = page.getByTestId("chain-status-ENT-SG-01");
  await expect(panel).toContainText("1 payment waiting for chain data");
  await expect(panel).toContainText("The chain data provider did not answer in time.");
  await expect(panel.getByRole("button", { name: "Re-check chain for ENT-SG-01" })).toBeVisible();
  await expectNoAxeViolations(page, "runs with a chain read waiting");
  await expectNoOverflow(page, "runs with a chain read waiting");
  await panel.scrollIntoViewIfNeeded();
  await shot(page, info, "a4-runs-chain-checks");

  await page.goto(`/control/merchant/payments/${encodeURIComponent(o.order_id)}`);
  await expect(page.getByTestId("chain-plain")).toContainText("In plain English: The chain data provider did not answer in time.");
  await expectNoAxeViolations(page, "payment waiting for chain data");
  await page.getByTestId("chain-plain").scrollIntoViewIfNeeded();
  await shot(page, info, "a4-payment-chain-plain");

  // Re-check reads the chain again and reconciles: the sample's recorded chain answers, so nothing waits any more
  await page.getByTestId("chain-plain").getByRole("button", { name: "Re-check chain for ENT-SG-01" }).click();
  await expect(page.getByTestId("chain-plain")).toContainText(/Reconciled \d+ payments|Nothing changed/);
});
