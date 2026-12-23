import { expect, test } from "@playwright/test";
import { ownerQuery, resetMerchantDatabase } from "./db";
import { expectNoAxeViolations, expectNoOverflow, settled, signIn } from "./helpers";

/*
 * v4 M3a (B150): the top-bar search from the mockups ("Search tx hash, address, invoice, counterparty"). A transaction
 * hash typed into ⌘K / Ctrl+K lists the transaction and opens the payment its match names. Fictional data.
 * MERCHANT_SCREENSHOT_DIR=<dir> saves the PR screenshots.
 */
const dir = process.env.MERCHANT_SCREENSHOT_DIR;

test("a transaction hash in the search opens its payment", async ({ page }, info) => {
  test.setTimeout(120_000);
  const phone = info.project.name === "mobile";
  await resetMerchantDatabase();
  const [hit] = await ownerQuery<{ h: string; o: string }>(`select x->>'txHash' as h, m.order_id as o from match_records m
    join organizations g on g.id = m.org_id cross join lateral jsonb_array_elements(coalesce(m.chain->'transfers', '[]'::jsonb)) x
    where g.slug = 'straits-demo-sg' and x->>'txHash' is not null order by 1 limit 1`);
  expect(hit, "the seeded organisation has a matched transfer").toBeTruthy();

  await signIn(page, "finance@straits-demo.example", info);
  await settled(page);
  await page.keyboard.press("Control+k");
  const box = page.getByRole("combobox");
  await expect(box).toHaveAttribute("placeholder", "Search tx hash, address, invoice, counterparty…");
  await box.fill(hit.h.slice(0, 14));
  const row = page.getByRole("option", { name: new RegExp(hit.h.slice(0, 14)) }).first();
  await expect(row).toBeVisible();
  await expect(row).toContainText("Transaction");
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    await expectNoAxeViolations(page, `search results, ${theme}`);
    await expectNoOverflow(page, `search results, ${theme}`);
    if (dir) await page.screenshot({ path: `${dir}/${phone ? 390 : 1440}-search-hash-${theme}.jpg`, type: "jpeg", quality: 80 });
  }
  await page.getByRole("option", { name: new RegExp(hit.h.slice(0, 14)) }).first().click();
  await expect(page).toHaveURL(new RegExp(`/control/merchant/payments/${encodeURIComponent(hit.o)}$`));
});
