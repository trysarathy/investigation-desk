import { expect, test } from "@playwright/test";
import { ownerQuery, resetMerchantDatabase } from "./db";
import { expectNoAxeViolations, expectNoOverflow, settled, signIn, submitAndConfirm } from "./helpers";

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
  // colours ease over 150 ms after a theme change; with reduced motion they switch at once, so axe never measures a
  // colour half way between the two themes (CI saw the Esc button at 4.41:1 mid-transition)
  await page.emulateMedia({ reducedMotion: "reduce" });
  await signIn(page, "ops@straits-demo.example", info);
  await submitAndConfirm(page, () => page.getByRole("button", { name: "Run reconciliation for ENT-SG-01" }).click(), /Reconciled \d+ payments/);
  const [hit] = await ownerQuery<{ h: string; o: string }>(`select x->>'txHash' as h, m.order_id as o from match_records m
    join organizations g on g.id = m.org_id cross join lateral jsonb_array_elements(coalesce(m.chain->'transfers', '[]'::jsonb)) x
    where g.slug = 'straits-demo-sg' and x->>'txHash' is not null order by 1 limit 1`);
  expect(hit, "the seeded organisation has a matched transfer").toBeTruthy();

  await settled(page);
  await page.keyboard.press("Control+k");
  const box = page.getByRole("dialog", { name: "Command palette" }).getByRole("combobox");
  await expect(box).toHaveAttribute("placeholder", "Search tx hash, address, invoice, counterparty…");
  await box.fill(hit.h.slice(0, 14));
  const row = page.getByRole("option", { name: new RegExp(hit.h.slice(0, 14)) }).first();
  await expect(row).toBeVisible();
  await expect(row).toContainText("Transaction");
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    // the whole page with the dialog open in the default (dark) theme; the dialog itself in both. In light the page
    // behind the dialog is dimmed on purpose, so its buttons read below 4.5:1 through the scrim (they are not usable then).
    if (theme === "dark") await expectNoAxeViolations(page, `search results, ${theme}`);
    await expectNoAxeViolations(page, `search dialog, ${theme}`, '[role="dialog"][aria-label="Command palette"]');
    await expectNoOverflow(page, `search results, ${theme}`);
    if (dir) await page.screenshot({ path: `${dir}/${phone ? 390 : 1440}-search-hash-${theme}.jpg`, type: "jpeg", quality: 80 });
  }
  await page.getByRole("option", { name: new RegExp(hit.h.slice(0, 14)) }).first().click();
  await expect(page).toHaveURL(new RegExp(`/control/merchant/payments/${encodeURIComponent(hit.o)}$`));
});
