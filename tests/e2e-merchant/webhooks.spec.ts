import { expect, test } from "@playwright/test";
import { Pool } from "pg";
import { resetMerchantDatabase } from "./db";
import { MERCHANT_E2E } from "./env";
import { expectNoAxeViolations, expectNoOverflow, nav, settled, signIn, submitAndConfirm } from "./helpers";

/*
 * v4 M5 part 4 (mockup 07-developers-dark): an Admin adds a webhook endpoint (signing secret shown once), sees the retry log
 * and removes the endpoint. Nothing is sent from here: the tries are written by the test. Fictional data only.
 * MERCHANT_SCREENSHOT_DIR=<dir> saves the PR screenshots.
 */
const dir = process.env.MERCHANT_SCREENSHOT_DIR;

/** Three deliveries: one answered, one failed and answered on the second try, one still being retried. */
async function writeTries() {
  const pool = new Pool({ connectionString: MERCHANT_E2E.ownerUrl });
  try {
    await pool.query(`WITH e AS (SELECT org_id, id FROM webhook_endpoints WHERE removed_at IS NULL LIMIT 1),
      d AS (INSERT INTO webhook_deliveries (org_id, endpoint_id, event_id, event_type, record_id, record_status, state, attempts, next_attempt_at)
        SELECT e.org_id, e.id, gen_random_uuid(), v.type, v.rec, 'matched', v.state, v.n, CASE WHEN v.state = 'waiting' THEN now() + interval '5 minutes' END
        FROM e, (VALUES ('exception.created','EX-1','delivered',1), ('payment.matched','BK-1','delivered',2), ('payment.matched','BK-2','waiting',1)) v(type, rec, state, n) RETURNING org_id, id, record_id)
      INSERT INTO webhook_attempts (org_id, delivery_id, attempt, at, http_status, error, duration_ms)
        SELECT d.org_id, d.id, v.n, now() - v.ago::interval, v.http, v.err, v.ms
        FROM d JOIN (VALUES ('EX-1',1,'1 minute',200,NULL,84), ('BK-1',1,'9 minutes',503,NULL,91), ('BK-1',2,'8 minutes',200,NULL,77), ('BK-2',1,'20 seconds',NULL,'timeout',5000)) v(rec, n, ago, http, err, ms) ON v.rec = d.record_id`);
  } finally { await pool.end(); }
}

test("Developers: add a webhook endpoint, see its secret once, read the retry log, remove it", async ({ page }, info) => {
  test.setTimeout(150_000);
  const where = (x: string) => `${x} (${info.project.name})`;
  const width = info.project.name === "mobile" ? 390 : 1440;
  await resetMerchantDatabase();
  await signIn(page, "admin@straits-demo.example", info);
  await nav(page, "Developers");
  const card = page.getByTestId("webhook-endpoints"), tries = page.getByTestId("webhook-tries");
  await expect(card).toContainText("No endpoint yet.");
  await expect(tries).toContainText("Nothing sent yet.");

  await settled(page);
  await page.getByTestId("add-webhook").locator("summary").click();
  await page.getByLabel("Endpoint address").fill("https://10.0.0.8/hooks");
  await page.getByRole("button", { name: "Add endpoint", exact: true }).click();
  await expect(card).toContainText("The address must be reachable on the public internet.");
  await expect(page.getByRole("checkbox", { name: /sync\.completed/ })).toBeChecked(); // B125: sent when a write into Xero finishes
  await page.getByLabel("Endpoint address").fill("https://ops.kestrelbay.example/hooks/clearline");
  await page.getByRole("button", { name: "Add endpoint", exact: true }).click();
  const secret = await page.getByTestId("one-time-key-value").inputValue();
  expect(secret).toMatch(/^whsec_[0-9a-f]{48}$/);
  await expectNoAxeViolations(page, where("webhooks, the secret shown once"));
  await expectNoOverflow(page, where("webhooks, the secret shown once"));
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByTestId("webhook-row")).toContainText("https://ops.kestrelbay.example/hooks/clearline");
  await expect(page.getByTestId("webhook-row")).toContainText("Nothing sent");
  expect(await page.content()).not.toContain(secret);

  await writeTries();
  await page.reload();
  await expect(page.getByTestId("webhook-row")).toContainText("50%"); // two of the four tries were answered
  await expect(page.getByTestId("webhook-try")).toHaveCount(4);
  await expect(page.getByTestId("webhook-try").first()).toContainText("No answer in 5 s");
  await expect(page.getByTestId("webhook-try").first()).toContainText("again");
  await expect(tries).toContainText("1 waiting");
  // B381: the head counts every try the log holds; nothing is cut, so no "Showing the newest" line
  await expect(page.getByTestId("webhook-tries-head")).toContainText("1 waiting · 4 tries · ");
  await expect(page.getByTestId("webhook-tries-capped")).toHaveCount(0);
  // B143: Export CSV holds every try with the short endpoint, never the full address
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-webhook-deliveries-csv").click()]);
  expect(download.suggestedFilename()).toMatch(/^clearline-webhook-deliveries-.+\.csv$/);
  const file = await (await import("node:fs/promises")).readFile((await download.path())!, "utf8");
  expect(file.split("\r\n")[0]).toBe("time_utc,event,endpoint,endpoint_id,delivery_id,attempt,http_status,result,duration_ms,delivery_state,next_try_utc");
  expect(file.trimEnd().split("\r\n")).toHaveLength(5);
  expect(file).toContain("No answer in 5 s");
  expect(file).not.toContain("ops.kestrelbay.example");
  // B192: the endpoints list exports too, short address plus id; the API keys list exports masked keys only
  const [hooksFile] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-webhook-endpoints-csv").click()]);
  expect(hooksFile.suggestedFilename()).toMatch(/^clearline-webhook-endpoints-.+\.csv$/);
  const hooksCsv = await (await import("node:fs/promises")).readFile((await hooksFile.path())!, "utf8");
  expect(hooksCsv.trimEnd().split("\r\n")).toHaveLength(2);
  expect(hooksCsv).toContain("ops…/clearline");
  expect(hooksCsv).not.toContain("ops.kestrelbay.example");
  // B192: both lists filter like every other one
  await tries.getByLabel("Filter deliveries").fill("no answer");
  await expect(page.getByTestId("webhook-try")).toHaveCount(1);
  await tries.getByLabel("Filter deliveries").fill("");
  await expect(page.getByTestId("webhook-try")).toHaveCount(4);
  await expectNoOverflow(page, where("webhooks, retry log"));
  // a squeezed column breaks words letter by letter, which neither axe nor the overflow check sees: every row stays low
  for (const id of ["webhook-row", "webhook-try"]) for (const r of await page.getByTestId(id).all()) expect((await r.boundingBox())!.height, where(id)).toBeLessThanOrEqual(76);
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await expectNoAxeViolations(page, where(`webhooks, ${theme}`));
    await page.evaluate(() => window.scrollTo(0, 0));
    if (dir) await page.screenshot({ path: `${dir}/${width}-developers-webhooks-${theme}.jpg`, type: "jpeg", quality: 80, fullPage: true });
  }

  await settled(page);
  await page.getByTestId("webhook-row").getByText("Remove").first().click();
  await submitAndConfirm(page, () => page.getByRole("button", { name: "Remove endpoint" }).click(), /the endpoint was removed/);
  await expect(card).toContainText("No endpoint yet.");
  await expect(page.getByTestId("webhook-try")).toHaveCount(4); // the log stays

  // B381: past the newest 50 the head counts them all and a line says only the newest are listed
  const pool = new Pool({ connectionString: MERCHANT_E2E.ownerUrl });
  try {
    await pool.query(`INSERT INTO webhook_attempts (org_id, delivery_id, attempt, at, http_status, error, duration_ms)
      SELECT d.org_id, d.id, 100 + g, now() - interval '1 day' - (g || ' minutes')::interval, 503, NULL, 9
      FROM (SELECT org_id, id FROM webhook_deliveries WHERE record_id = 'BK-2' LIMIT 1) d, generate_series(1, 60) g`);
  } finally { await pool.end(); }
  await page.reload();
  await expect(page.getByTestId("webhook-try")).toHaveCount(50);
  await expect(page.getByTestId("webhook-tries-head")).toContainText("64 tries · UTC");
  await expect(page.getByTestId("webhook-tries-capped")).toHaveText("Showing the newest 50 of 64 tries. Export CSV has all of them.");
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await expectNoAxeViolations(page, where(`webhooks capped, ${theme}`));
    await expectNoOverflow(page, where(`webhooks capped, ${theme}`));
    if (dir) { await tries.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${dir}/${width}-developers-webhooks-capped-${theme}.jpg`, type: "jpeg", quality: 80 }); }
  }
});
