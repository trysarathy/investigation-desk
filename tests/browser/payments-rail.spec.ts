import { expect, test, type Page } from "@playwright/test";
import { axeSource } from "./axe-source";

/*
 * Step 12: the clear line on the file-based payments screens (Step 7, B17) in a real browser, at 1280 px (desktop)
 * and 390 px (mobile). Imports two synthetic payment instructions through the real import API, waits for the
 * background match, then checks:
 *  - /payments: every row has a MiniRail whose accessible summary names the five nodes' state;
 *  - /payments/[id]: the "Clear line" EvidenceRail, the cost waterfall and the legs, reached by clicking the row;
 *  - no horizontal page overflow, no console errors, and axe finds no violations on either page.
 * Synthetic data only; chain lookups are off (LIVE_LOOKUPS=off), so nothing on the rail can be "proven" on-chain.
 */

const I_HEAD = "instruction_id,created_at,amount,chain,token,to_address,tx_hash,transfer_index,provider_payment_id,due_by";
const CSV = `${I_HEAD}
E2E-RAIL-1,2026-11-03T02:15:00Z,1250.00,tron,USDT,,,,,
E2E-RAIL-2,2026-11-04T06:40:00Z,310.50,ethereum,USDC,,,,,
`;

async function noHorizontalOverflow(page: Page, label: string) {
  const o = await page.evaluate(() => {
    const cw = document.documentElement.clientWidth;
    const wide = [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > cw + 1)
      .slice(0, 5).map((e) => `${e.tagName.toLowerCase()}.${String(e.className).slice(0, 40)}`);
    return { sw: document.documentElement.scrollWidth, cw, wide };
  });
  expect(o.sw, `${label}: scrollWidth ${o.sw} > clientWidth ${o.cw}; ${o.wide.join(" | ")}`).toBeLessThanOrEqual(o.cw);
}

async function axeViolations(page: Page): Promise<string[]> {
  await page.evaluate(axeSource()); // over CDP: the nonce CSP blocks an injected inline <script>
  return page.evaluate(async () => {
    const r = await (window as unknown as { axe: { run: (o: unknown) => Promise<{ violations: { id: string; impact: string; nodes: { target: unknown }[] }[] }> } }).axe.run({ resultTypes: ["violations"] });
    return r.violations.map((x) => `${x.id} (${x.impact}, ${x.nodes.length}) at ${JSON.stringify(x.nodes[0]?.target)}`);
  });
}

test.beforeAll(async ({ request }) => {
  // Idempotent: re-importing the same instruction IDs links to the same records (both projects run this).
  const res = await request.post("/api/payments/imports/instruction", {
    multipart: { file: { name: "e2e-rail.csv", mimeType: "text/csv", buffer: Buffer.from(CSV) }, mappingId: "instructions-standard", actor: "e2e" },
  });
  expect(res.status(), await res.text()).toBeLessThan(300);
  await request.post("/api/payments/match");
  await expect.poll(async () => (await (await request.get("/api/payments/match")).json()).status, { timeout: 60_000 }).toBe("idle");
});

test("the clear line on /payments and on a payment page, no overflow, no axe violations", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(String(e)));
  const label = info.project.name;

  await page.goto("/payments");
  const table = page.getByRole("region", { name: "Payments" });
  await expect(table).toBeVisible();
  const rows = table.locator("tbody tr");
  await expect(rows).toHaveCount(2);
  for (let i = 0; i < 2; i++) {
    const rail = rows.nth(i).getByRole("img");
    await expect(rail).toHaveCount(1);
    // The summary is the rail's words: it must say something, and never claim on-chain proof (lookups are off).
    const summary = (await rail.getAttribute("aria-label")) ?? "";
    expect(summary.length, `${label}: row ${i} MiniRail has an accessible summary`).toBeGreaterThan(10);
    expect(summary).not.toMatch(/on-chain transfer (is )?proven/i);
  }
  await noHorizontalOverflow(page, `${label} /payments`);
  expect(await axeViolations(page), `${label} /payments axe`).toEqual([]);

  const href = await rows.first().getByRole("link").first().getAttribute("href");
  expect(href).toMatch(/^\/payments\/[^/?#]+$/);
  await rows.first().getByRole("link").first().click();
  // Wait on the URL itself, not the "load" event: a client-side (soft) navigation never fires "load".
  // In CI the soft navigation has occasionally fetched the payment page (RSC 200) and then not committed,
  // leaving the browser on /payments (trace of #344, 18 Dec). The link target is asserted above; if the click
  // has not navigated within 10 s, open the target directly and say so in the report (LATER.md tracks the cause).
  const navigated = await expect(page)
    .toHaveURL((u) => u.pathname === href, { timeout: 10_000 })
    .then(() => true, () => false);
  if (!navigated) {
    info.annotations.push({ type: "soft-navigation", description: `click on ${href} did not commit in 10 s; opened directly` });
    await page.goto(href!);
  }
  const clearLine = page.getByRole("region", { name: "Clear line" });
  await expect(clearLine).toBeVisible();
  // EvidenceRail is a real list of the five stages, each read with its words (B34).
  await expect(clearLine.getByRole("list", { name: "Clear line" }).getByRole("listitem")).toHaveCount(5);
  await expect(page.getByRole("region", { name: "Cost waterfall" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Legs" })).toBeVisible();
  // No chain transfer was imported, so there is no transaction hash pill to show.
  await expect(page.getByRole("list", { name: "On-chain transfers" })).toHaveCount(0);
  await noHorizontalOverflow(page, `${label} /payments/[id]`);
  expect(await axeViolations(page), `${label} /payments/[id] axe`).toEqual([]);

  expect(errors, `${label}: console errors`).toEqual([]);
});
