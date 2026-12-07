import { expect, test } from "@playwright/test";
import { api, expectNoAxeViolations, expectNoOverflow, shot, signIn } from "./helpers";
import { ownerQuery, resetMerchantDatabase } from "./db";

/* A1: while a background run reads an entity's chain data, its payments say "Checking chain…" and the page says how
   far the run is (read from the job's progress). The page keeps the run going and reloads once it is done. Here no jobs
   login is configured, so the job stays queued: the page shows the state and nothing pretends it finished. */

test("payments show 'Checking chain…' while a background run reads the entity's chain", async ({ page }, info) => {
  test.setTimeout(180_000);
  await resetMerchantDatabase();
  await signIn(page, "ops@straits-demo.example", info);
  // the sample's payments exist once reconciled; then a background run for ENT-SG-01 is part-way through
  expect((await api(page, "POST", "/api/control/merchant/reconcile", { entityId: "ENT-SG-01" })).status()).toBe(200);
  const [m] = await ownerQuery<{ org_id: string; user_id: string }>(
    `select m.org_id, m.user_id from organization_memberships m join users u on u.id = m.user_id join merchant_entities e on e.org_id = m.org_id and e.id = 'ENT-SG-01' where u.email = $1 limit 1`, ["ops@straits-demo.example"]);
  await ownerQuery(`insert into jobs (org_id, entity_id, kind, trigger, dedupe_key, run_as, run_after, params, result)
    values ($1, 'ENT-SG-01', 'reconcile', 'manual', $2, $3, now(), '{"chainSlices": true}', '{"done": [], "targets": 58, "read": 21, "slices": 2}')`, [m.org_id, `manual:cc-${Date.now()}`, m.user_id]);
  await page.goto("/control/merchant/payments?entity=ENT-SG-01");
  await expect(page.getByTestId("chain-checks")).toContainText("Checking chain… ENT-SG-01: 21 of 58 chain reads done.");
  await expect(page.getByTestId("checking-chain").first()).toHaveText("Checking chain…");
  await expectNoAxeViolations(page, "payments while checking chain");
  await expectNoOverflow(page, "payments while checking chain");
  await shot(page, info, "a1-checking-chain");
});
