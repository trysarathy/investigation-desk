import { expect, test } from "@playwright/test";
import { resetMerchantDatabase } from "./db";
import { MERCHANT_E2E } from "./env";
import { download, expectNoAxeViolations, expectNoOverflow, nav, settled, signIn } from "./helpers";

/*
 * v4 M4 "Try a real wallet" (style of mockup 06-wallets-dark). This suite never reads a real chain: the refusal is the
 * server's own; the result is a fictional answer in the server's shape. MERCHANT_SCREENSHOT_DIR=<dir> saves screenshots.
 */
const dir = process.env.MERCHANT_SCREENSHOT_DIR, API = "/api/control/merchant/wallets/try", ADDRESS = "0x" + "ab12cd34ef".repeat(4);
const CONTRACT = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
const transfers = Array.from({ length: 12 }, (_, i) => ({ network: i % 3 ? "ethereum" : "base", txHash: `0x${(i + 17).toString(16).repeat(32)}`, logIndex: i, time: `2026-12-${String(20 - i).padStart(2, "0")}T0${i % 10}:1${i % 6}:00.000Z`, from: `0x${(i + 33).toString(16).repeat(20)}`, to: ADDRESS, symbol: i % 3 === 1 ? "USDT" : "USDC", contract: i % 3 === 1 ? "0xdAC17F958D2ee523a2206206994597C13D831ec7" : CONTRACT, amount: `${(i + 1) * 1250}.50`, amountBaseUnits: `${(i + 1) * 1250}500000`, block: String(21_000_000 - i * 700), confirmations: i ? "900" : "4", final: i > 0 }));
const result = { address: ADDRESS, days: 30, from: "2026-11-21T00:00:00.000Z", to: "2026-12-21T00:00:00.000Z", networks: [{ network: "ethereum", name: "Ethereum", ok: true, transfers: 8, message: null }, { network: "base", name: "Base", ok: true, transfers: 4, message: null }], notRead: ["Polygon", "Arbitrum One"], transfers, total: 12, notFinal: 1, totals: [{ network: "ethereum", symbol: "USDC", amount: "37502.00", transfers: 4 }, { network: "ethereum", symbol: "USDT", amount: "32502.00", transfers: 4 }, { network: "base", symbol: "USDC", amount: "27502.00", transfers: 4 }], lookalikes: 2, unresolved: 0 };

test("Try a real wallet: from Wallets, a plain refusal, then the transfers ready to match", async ({ page, playwright }, info) => {
  test.setTimeout(150_000);
  const phone = info.project.name === "mobile", where = (x: string) => `${x} (${info.project.name})`, size = phone ? 390 : 1440;
  const shoot = async (name: string) => { if (dir) await page.screenshot({ path: `${dir}/${size}-${name}.jpg`, type: "jpeg", quality: 80, fullPage: true }); };
  await resetMerchantDatabase();
  const outside = await playwright.request.newContext({ baseURL: MERCHANT_E2E.origin });
  expect((await outside.post(API, { headers: { origin: MERCHANT_E2E.origin }, data: { address: ADDRESS, days: 30 } })).status()).toBe(401);
  expect((await outside.post(API, { headers: { origin: "https://other.example" }, data: { address: ADDRESS, days: 30 } })).status()).toBe(403);
  await outside.dispose();

  await signIn(page, "admin@straits-demo.example", info);
  await nav(page, "Wallets");
  await settled(page);
  await page.getByTestId("try-wallet-link").click();
  await expect(page.getByRole("heading", { level: 1, name: "Try a real wallet" })).toBeVisible();
  await expectNoAxeViolations(page, where("try wallet, empty"));
  await expectNoOverflow(page, where("try wallet, empty"));

  const read = page.getByRole("button", { name: "Read transfers" }), field = page.getByLabel("Wallet address");
  await field.fill("0x1234");
  await read.click();
  await expect(page.getByTestId("try-error")).toContainText("this one has 4");
  await field.fill(ADDRESS);
  await expect(page.getByText("Ethereum wallet · reading USDC and USDT")).toBeVisible();
  await read.click(); // the server's own answer: live reads are off in this suite
  await expect(page.getByTestId("try-error")).toContainText("not switched on here yet");
  await expectNoAxeViolations(page, where("try wallet, refused"));

  await page.route(`**${API}`, async (route) => { await new Promise((r) => setTimeout(r, 600)); await route.fulfill({ json: result }); });
  await read.click();
  await expect(page.getByRole("status", { name: /Reading the chain/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "12 transfers received in 30 days" })).toBeVisible();
  await expect(page.getByTestId("try-row")).toHaveCount(12);
  await expect(page.getByTestId("try-row").first()).toContainText("Not final · 4 confirmations");
  await expect(page.getByText("2 transfers of another token left out")).toBeVisible();
  await expectNoAxeViolations(page, where("try wallet, result"));
  await expectNoOverflow(page, where("try wallet, result"));
  await shoot("try-wallet-dark");
  const csv = await download(page, () => page.getByRole("button", { name: "Export CSV" }).click());
  expect(csv.name).toBe("clearline-wallet-0xab12cd-2026-12-21.csv");
  expect(csv.bytes.toString().trim().split("\r\n")).toHaveLength(13);
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  await page.evaluate(() => new Promise(requestAnimationFrame).then(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))))); // the colours fade: check the final ones
  await expectNoAxeViolations(page, where("try wallet, result, light"));
  await shoot("try-wallet-light");
});
