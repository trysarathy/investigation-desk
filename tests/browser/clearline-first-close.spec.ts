import { expect, test, type Page } from "@playwright/test";
import { tronHexToBase58 } from "../../src/lib/clearline/merchant/chain/base58";

/*
 * Step 12/12, WOW 1 in the browser: the First close page (§10 screen 1). Paste wallets → each is detected (Ethereum or
 * Tron, the stablecoins read there), a bad one says what is wrong in a plain sentence → "Run the demo company" streams
 * the real run events and ends with the matched summary. Runs in the desktop (1440, then 1280) and iPhone 13 (390)
 * projects; no horizontal scroll at any of them. The addresses are built from fixed fictional bytes, not anyone's wallet.
 */
const ETH = "0x" + "ab12cd34ef".repeat(4);
const TRON = tronHexToBase58("11".repeat(20));

async function noOverflow(page: Page, where: string) {
  const sizes = page.viewportSize()!.width >= 1280 ? [page.viewportSize()!.width, 1280] : [page.viewportSize()!.width];
  const before = page.viewportSize()!;
  for (const width of sizes) {
    await page.setViewportSize({ width, height: before.height });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `${where} at ${width} px`).toBeLessThanOrEqual(0);
  }
  await page.setViewportSize(before);
}

test("First close: pasted wallets are detected, a bad one is explained, the demo company runs with live progress", async ({ page }) => {
  await page.goto("/clearline/first-close");
  await expect(page.getByRole("heading", { level: 1, name: "What do you want to close?" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Run on my data" })).toBeDisabled(); // nothing pasted yet

  await page.getByLabel(/Paste one or more receiving addresses/).fill([ETH, TRON, ETH, "0x" + "0".repeat(40)].join("\n"));
  const wallets = page.locator("#fc-wallets");
  await expect(wallets.getByText("Ethereum wallet · reading USDC and USDT")).toBeVisible();
  await expect(wallets.getByText(/Tron wallet/)).toBeVisible();
  await expect(wallets.getByRole("alert")).toContainText("zero address");
  await expect(wallets.getByText("1 duplicate address counted once.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Run on my data" })).toBeEnabled();
  await expect(wallets.getByText("Read-only: Clearline only reads these addresses. It never holds keys or sends anything.")).toBeVisible();
  await noOverflow(page, "first close, wallets pasted");

  await page.getByRole("button", { name: "No data yet? Run the demo company" }).click();
  await expect(page.getByText("Sample data:", { exact: false })).toBeVisible();
  await expect(page.getByText(/^Matched in \d+\.\d s on the server/)).toBeVisible({ timeout: 30_000 });
  const lines = page.locator("ol[aria-live=polite] > li");
  expect(await lines.count()).toBeGreaterThanOrEqual(3); // reading transfers, invoices found, …, done
  await expect(page.locator("ol[aria-live=polite]")).toHaveAttribute("aria-busy", "false");
  await noOverflow(page, "first close, demo finished");
});
