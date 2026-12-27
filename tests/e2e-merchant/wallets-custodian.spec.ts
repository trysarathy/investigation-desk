import { expect, test } from "@playwright/test";
import { resetMerchantDatabase } from "./db";
import { download, expectNoAxeViolations, expectNoOverflow, settled, signIn, submitAndConfirm } from "./helpers";

/*
 * v4 M1 (B240): the Wallets "Custodian" tab. Finance uploads a custodian's transaction history as a CSV; a file with a
 * wrong line stores nothing and names the line; the stored movements are listed with exact amounts. An Admin reads the
 * tab but has no upload. Fictional data only. MERCHANT_SCREENSHOT_DIR=<dir> saves the PR screenshots.
 */
const dir = process.env.MERCHANT_SCREENSHOT_DIR;
const FILE = [
  "id,vault,direction,asset,amount,network,tx hash,counterparty,time",
  "cv-1,Vault 3,deposit,USDC,9007199254.740993,ethereum,0xabc,0xfeed,2026-11-03T09:15:00Z",
  "cv-2,Vault 3,withdrawal,USDT,12.5,tron,,TXYZ,2026-11-04T10:00:00Z",
].join("\n");
const file = (text: string) => ({ name: "custody.csv", mimeType: "text/csv", buffer: Buffer.from(text) });

test("Wallets > Custodian: upload a custodian file, a wrong line stores nothing, exact amounts listed", async ({ page, context }, info) => {
  test.setTimeout(150_000);
  const phone = info.project.name === "mobile", where = (x: string) => `${x} (${info.project.name})`;
  await resetMerchantDatabase();
  await signIn(page, "finance@straits-demo.example", info);
  await page.goto("/control/merchant/wallets?tab=custodian");
  await settled(page);
  await expect(page.getByTestId("wallet-tab-custodian")).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("wallet-tab-listed")).not.toHaveAttribute("aria-current", "page");
  await expect(page.getByText("No custodian or exchange movements yet.")).toBeVisible();
  await expect(page.getByTestId("export-wallets-csv")).toHaveCount(0);
  await expect(page.getByTestId("export-offchain-csv")).toHaveCount(0); // nothing to export yet
  await expectNoAxeViolations(page, where("custodian, empty"));
  await expectNoOverflow(page, where("custodian, empty"));

  const open = async () => { if (!(await page.getByLabel("CSV file").isVisible())) await page.getByTestId("import-offchain").locator("summary").click(); await expect(page.getByLabel("CSV file")).toBeVisible({ timeout: 1_000 }); };
  await expect(open).toPass();
  await page.getByLabel("Account name").fill("Custody vault 3 (fictional)");
  await page.getByLabel("CSV file").setInputFiles(file(`${FILE}\ncv-9,Vault 3,in,USDC,"1,000",,,,2026-11-06T00:00:00Z\n`));
  await expectNoAxeViolations(page, where("custodian, upload form"));
  await expectNoOverflow(page, where("custodian, upload form"));
  await page.getByRole("button", { name: "Upload file" }).click();
  await expect(page.getByTestId("import-offchain-form").getByRole("alert")).toContainText("Nothing was stored. Line 4: amount \"1,000\"");

  await page.getByLabel("CSV file").setInputFiles(file(FILE));
  await submitAndConfirm(page, () => page.getByRole("button", { name: "Upload file" }).click(), /2 movements stored/);
  await page.goto("/control/merchant/wallets?tab=custodian");
  await settled(page);
  const rows = page.getByTestId("offchain-row");
  await expect(rows).toHaveCount(2);
  await expect(page.getByTestId("wallet-tab-custodian")).toContainText("2");
  await expect(rows.filter({ hasText: "USDC" })).toContainText("9007199254.740993");
  await expect(rows.filter({ hasText: "USDC" })).toContainText("Received");
  await expect(rows.filter({ hasText: "USDT" })).toContainText("12.500000");
  await expect(rows.filter({ hasText: "USDT" })).toContainText("Sent");
  // B241: what the chain shows; no fact has hash 0xabc, and the TRON line names no hash
  await expect(rows.filter({ hasText: "USDC" }).getByTestId("offchain-onchain")).toHaveText("Not seen on chain");
  await expect(rows.filter({ hasText: "USDT" }).getByTestId("offchain-onchain")).toHaveText("No hash in the file");
  // B244: the hash can be copied, and only a transaction the chain shows links to Transactions (none here)
  await expect(rows.filter({ hasText: "USDC" }).getByTestId("offchain-hash")).toHaveAttribute("data-value", "0xabc");
  await expect(page.getByTestId("offchain-tx-link")).toHaveCount(0);
  // B243: one line counts the states, and the on-chain words are searchable
  await expect(page.getByTestId("offchain-summary")).toContainText("Not seen on chain: 1 · No hash in the file: 1.");
  await page.getByLabel("Search movements").fill("not seen");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("9007199254.740993");
  await page.getByLabel("Search movements").fill("");
  await expect(rows).toHaveCount(2);
  const csv = await download(page, () => page.getByTestId("export-offchain-csv").click());
  expect(csv.name).toMatch(/^clearline-wallets-custodian-.*\.csv$/);
  expect(csv.bytes.toString("utf8")).toContain("Custody vault 3 (fictional),Vault 3,cv-1,Received,9007199254.740993,USDC,ethereum,0xabc,Not seen on chain,0xfeed,ENT-SG-01");
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await expectNoAxeViolations(page, where(`custodian, listed, ${theme}`));
    await expectNoOverflow(page, where(`custodian, listed, ${theme}`));
    if (dir) await page.screenshot({ path: `${dir}/${phone ? 390 : 1440}-wallets-custodian-${theme}.jpg`, type: "jpeg", quality: 80, fullPage: true });
  }

  // The same file again: nothing new, the first upload kept as it was
  await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
  await expect(open).toPass();
  await page.getByLabel("Account name").fill("Custody vault 3 (fictional)");
  await page.getByLabel("CSV file").setInputFiles(file(FILE));
  await submitAndConfirm(page, () => page.getByRole("button", { name: "Upload file" }).click(), /0 movements stored; 2 were already stored/);

  // B246: Integrations lists the stored file as a data source and once in its sync log (the repeat stored nothing new)
  await page.goto("/control/merchant/connect");
  await settled(page);
  await expect(page.getByTestId("source-custodian")).toContainText("Custodian file");
  await expect(page.getByTestId("source-exchange")).toHaveCount(0);
  const logRow = page.getByTestId("sync-row").filter({ hasText: "Custodian file" });
  await expect(logRow).toHaveCount(1);
  await expect(logRow).toContainText("Custody vault 3 (fictional)");
  await expect(logRow).toContainText("2 movements");
  await expect(logRow.getByRole("link", { name: "Custody vault 3 (fictional)" })).toHaveAttribute("href", "/control/merchant/wallets?tab=custodian");
  await expect(page.getByTestId("connect-offchain").getByRole("link", { name: "Open Wallets, Custodian" })).toHaveAttribute("href", "/control/merchant/wallets?tab=custodian");
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await expectNoAxeViolations(page, where(`integrations, custodian file, ${theme}`));
    await expectNoOverflow(page, where(`integrations, custodian file, ${theme}`));
    if (dir) await page.screenshot({ path: `${dir}/${phone ? 390 : 1440}-integrations-custodian-${theme}.jpg`, type: "jpeg", quality: 80, fullPage: true });
  }

  await context.clearCookies();
  await signIn(page, "admin@straits-demo.example", info);
  await page.goto("/control/merchant/wallets?tab=custodian");
  await settled(page);
  await expect(page.getByTestId("offchain-row")).toHaveCount(2);
  await expect(page.getByTestId("import-offchain")).toHaveCount(0);
  await expect(page.getByText(/Finance or Payment Operations uploads/)).toHaveCount(0); // only shown when the list is empty
});
