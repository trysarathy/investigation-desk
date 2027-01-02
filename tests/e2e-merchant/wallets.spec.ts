import { expect, test } from "@playwright/test";
import { ownerQuery, resetMerchantDatabase } from "./db";
import { expectNoAxeViolations, expectNoOverflow, nav, settled, signIn, submitAndConfirm } from "./helpers";

/*
 * v4 M3b (mockup 06-wallets-dark): the Wallets screen. An Admin lists two addresses, sees their
 * transfers, and removes one; its history stays. Everyone else reads. Fictional data only.
 * MERCHANT_SCREENSHOT_DIR=<dir> saves the PR screenshots.
 */
/** Fictional bytes, valid as addresses (as in the onboarding suite). */
const WALLETS = [["TBXSw8fM4jpQkGc6zZjsVABFpVN7UvXPdV", "Treasury – Tron"], ["0x" + "ab12cd34ef".repeat(4), "Collections – ETH"]] as const;
const dir = process.env.MERCHANT_SCREENSHOT_DIR;

test("Wallets: deposit addresses, add a wallet, remove it, confirmation depth", async ({ page, context }, info) => {
  test.setTimeout(150_000);
  const phone = info.project.name === "mobile", where = (x: string) => `${x} (${info.project.name})`;
  await resetMerchantDatabase();
  await signIn(page, "admin@straits-demo.example", info);
  await nav(page, "Wallets");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Wallets");
  // B372: with no wallet listed and payments already received, the page opens on the deposit addresses, and the title
  // and the sidebar count them
  await expect(page.getByTestId("wallet-tab-deposit")).toHaveAttribute("aria-current", "page");
  const deposits = (await page.getByTestId("wallet-tab-deposit").locator("span").textContent())!.trim();
  expect(Number(deposits.replace(/,/g, "")), "payments arrived on deposit addresses").toBeGreaterThan(0);
  await expect(page.getByTestId("wallets-count")).toHaveText(deposits);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(/deposit address/);
  if (!phone) await expect(page.getByTestId("nav-count-wallets")).toHaveText(deposits);
  await expect(page.getByTestId("wallet-row").first()).toBeVisible();
  await page.getByTestId("wallet-tab-listed").click();
  await expect(page.getByTestId("wallet-tab-listed")).toHaveAttribute("aria-current", "page");
  await expect(page.getByText("No wallet listed yet.")).toBeVisible();
  // B202: the empty state links the addresses payments already arrived on, so it is not a dead end
  await expect(page.getByTestId("wallets-empty-deposit-link")).toContainText(/^See the \d[\d,]* deposit address(es)? payments arrived on\.$/);
  await expect(page.getByTestId("depth-table")).toContainText("finalized checkpoint");
  // mockup 06 "Settings › Chains" (B218): the card header opens Settings > Confirmation depths
  await expect(page.getByTestId("depth-settings-link")).toHaveAttribute("href", "/control/merchant/settings?tab=depths");
  await expectNoAxeViolations(page, where("wallets, empty"));
  await expectNoOverflow(page, where("wallets, empty"));
  if (dir) for (const theme of ["dark", "light"] as const) { // B202: the empty state with its link, both themes
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await expectNoAxeViolations(page, where(`wallets, empty, ${theme}`));
    await page.screenshot({ path: `${dir}/${phone ? 390 : 1440}-wallets-empty-${theme}.jpg`, type: "jpeg", quality: 80 });
  }
  await page.getByTestId("wallets-empty-deposit-link").click();
  await expect(page.getByTestId("wallet-tab-deposit")).toHaveAttribute("aria-current", "page");
  await page.goto("/control/merchant/wallets?tab=listed");

  await test.step("the addresses payments arrived on, and the senders, come from the stored transfers", async () => {
    for (const tab of ["deposit", "counterparty"]) {
      await page.goto(`/control/merchant/wallets?tab=${tab}`);
      await expect(page.getByTestId("wallet-row").filter({ hasText: "TRON" }).first()).toContainText("USDT");
      await expectNoAxeViolations(page, where(`wallets, ${tab}`));
      await expectNoOverflow(page, where(`wallets, ${tab}`));
    }
  });

  await test.step("the columns a person hides stay hidden after a reload, per tab (B185)", async () => {
    await page.goto("/control/merchant/wallets?tab=deposit");
    const read = page.getByRole("columnheader", { name: /^Sync/ });
    await expect(read).toBeVisible();
    await page.getByRole("button", { name: "Columns" }).click();
    await page.getByRole("checkbox", { name: "Sync" }).uncheck();
    await page.keyboard.press("Escape");
    await page.reload();
    await page.getByTestId("wallet-row").first().waitFor();
    await expect(read).toHaveCount(0);
    await page.goto("/control/merchant/wallets?tab=counterparty");
    await page.getByTestId("wallet-row").first().waitFor();
    await expect(read).toBeVisible(); // another tab keeps its own columns
    await page.goto("/control/merchant/wallets?tab=deposit");
    await page.getByRole("button", { name: "Columns" }).click();
    await page.getByRole("checkbox", { name: "Sync" }).check();
    await page.keyboard.press("Escape");
    await expect(read).toBeVisible();
  });

  await test.step("the Admin adds two named wallets", async () => {
    await page.goto("/control/merchant/wallets");
    for (const [address, label] of WALLETS) {
      await settled(page);
      await expect(async () => { if (!(await page.getByLabel("Wallet addresses").isVisible())) await page.getByTestId("add-wallet").locator("summary").click(); await expect(page.getByLabel("Wallet addresses")).toBeVisible({ timeout: 1_000 }); }).toPass();
      await page.getByLabel("Wallet addresses").fill(address);
      await page.getByLabel("Label", { exact: true }).fill(label);
      if (label === WALLETS[0][1]) { await expectNoOverflow(page, where("wallets, add form")); await expectNoAxeViolations(page, where("wallets, add form")); }
      await submitAndConfirm(page, () => page.getByRole("button", { name: "Save wallets" }).click(), /the wallets were added/);
      await expect(page.getByTestId("wallet-row").filter({ hasText: label })).toContainText("No transfers read yet");
    }
    await expect(page.getByTestId("wallets-count")).toHaveText("2");
  });

  await test.step("a listed wallet shows the transfers it received", async () => {
    // the fictional chain facts of the demo, copied to the listed addresses (what a chain read would store)
    for (const [address] of WALLETS) await ownerQuery(`insert into chain_transfers (org_id, network, tx_hash, log_index, token_contract, from_address, to_address, amount_base_units, decimals, block, block_time, confirmations, finalised, source, entity_id)
      select c.org_id, c.network, c.tx_hash || '_w', c.log_index, c.token_contract, c.from_address, $1, c.amount_base_units, c.decimals, c.block, now() - interval '3 days', c.confirmations, c.finalised, c.source, c.entity_id
      from chain_transfers c join entity_wallets w on w.org_id = c.org_id and w.entity_id = c.entity_id and w.network = c.network and w.address = $1`, [address]);
    await page.goto("/control/merchant/wallets");
    const row = page.getByTestId("wallet-row").filter({ hasText: WALLETS[0][1] });
    await expect(row).toContainText("Recorded, not live");
    await expect(row).toContainText("USDT");
  });

  await test.step("Export CSV downloads the open tab's rows", async () => {
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-wallets-csv").click()]);
    expect(download.suggestedFilename()).toMatch(/^clearline-wallets-listed-.*\.csv$/);
    const text = await (await download.createReadStream()).toArray().then((c) => Buffer.concat(c).toString("utf8"));
    expect(text.split("\r\n")[0]).toBe("label,entity,network,address,tokens,received_30d,transfers_30d,transfers_all,unlisted_token_transfers,last_block,last_transfer_at,lag_blocks,read_status");
    for (const [address, label] of WALLETS) { expect(text).toContain(`${label},`); expect(text).toContain(address); }
  });
  if (dir) {
    for (const theme of ["dark", "light"] as const) {
      await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)))); // colour transitions done, so axe reads the final colours
      await expectNoAxeViolations(page, where(`wallets, ${theme}`));
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: `${dir}/${phone ? 390 : 1440}-wallets-${theme}.jpg`, type: "jpeg", quality: 80, fullPage: true });
    }
  }

  await test.step("a wallet the continuous reader follows shows its block, how far behind it is, and what went wrong", async () => {
    // Base cannot be listed from the screen yet (the founder's switch), so the rows a pass would save are written here
    await ownerQuery(`with w as (insert into entity_wallets (org_id, entity_id, network, address, label)
        select org_id, entity_id, 'base', v.a, v.l from (select org_id, entity_id from entity_wallets order by created_at limit 1) x, (values ('0x${"cd".repeat(20)}', 'Collections – Base'), ('0x${"ef".repeat(20)}', 'Payouts – Base')) v(a, l) returning *),
      s as (insert into chain_streams (org_id, entity_id, wallet_id, chain_id, version, start_block, cursor_block, final_block, head_block, checkpoints) select org_id, entity_id, id, 8453, 1, 39000000, 39481877, 39475000, 39481902, '[]' from w returning 1)
      insert into chain_stream_tries (org_id, entity_id, wallet_id, chain_id, tried_at, next_try_at, failures, error)
        select org_id, entity_id, id, 8453, now(), now() + interval '2 minutes', case when label like 'Payouts%' then 2 else 0 end, case when label like 'Payouts%' then 'rate_limited' end from w`);
    await page.goto("/control/merchant/wallets");
    await expect(page.getByTestId("wallet-row").filter({ hasText: "Collections – Base" })).toContainText(/39,481,877.*25 blocks.*Synced/);
    await expect(page.getByTestId("wallet-row").filter({ hasText: "Payouts – Base" })).toContainText("Rate-limited · retrying at");
    // B110: the top bar says it in one line and links here (hidden on a phone, where the bar has no room)
    await expect(page.getByTestId("sync-status")).toHaveText("1 chain needs attention");
    await expect(page.getByTestId("sync-status")).toHaveAttribute("href", "/control/merchant/wallets");
    for (const [path, name, id] of [["wallets", "wallets-sync", ""], ["connect", "integrations-sync", "source-base"], ["overview", "overview-sync", "connector-base"]]) {
      await page.goto(`/control/merchant/${path}`);
      if (id) await expect(page.getByTestId(id)).toContainText(/39,481,877.*25 blocks.*Rate-limited/); // the worst wallet speaks for the chain
      await expectNoOverflow(page, where(name));
      for (const theme of ["light", "dark"] as const) {
        await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
        await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
        await expectNoAxeViolations(page, where(`${name}, ${theme}`));
        if (dir) await page.screenshot({ path: `${dir}/${phone ? 390 : 1440}-${name}-${theme}.jpg`, type: "jpeg", quality: 80, fullPage: true });
      }
    }
  });

  await test.step("removing it keeps its history under Removed", async () => {
    await page.goto("/control/merchant/wallets");
    await settled(page);
    const row = page.getByTestId("wallet-row").filter({ hasText: "Treasury – Tron" });
    await row.locator("details summary").click();
    await submitAndConfirm(page, () => row.getByRole("button", { name: "Remove wallet" }).click(), /the wallet was removed/);
    await page.goto("/control/merchant/wallets?tab=removed");
    await expect(page.getByTestId("wallet-row")).toContainText("Treasury – Tron");
    await expectNoAxeViolations(page, where("wallets, removed"));
  });

  await test.step("Import CSV lists several wallets, each with its own label, and refuses a file with a wrong row (B217)", async () => {
    await page.goto("/control/merchant/wallets");
    await settled(page);
    const before = Number(await page.getByTestId("wallets-count").textContent());
    const open = async () => { if (!(await page.getByLabel("CSV file").isVisible())) await page.getByTestId("import-wallets").locator("summary").click(); await expect(page.getByLabel("CSV file")).toBeVisible({ timeout: 1_000 }); };
    await expect(open).toPass();
    const file = (text: string) => ({ name: "wallets.csv", mimeType: "text/csv", buffer: Buffer.from(text) });
    const [e1, e2] = [`0x${"9a".repeat(20)}`, `0x${"8b".repeat(20)}`];
    await page.getByLabel("CSV file").setInputFiles(file(`label,address\nCollections – ETH 2,${e1}\nBroken,0x123\n`));
    await expectNoOverflow(page, where("wallets, import form"));
    await expectNoAxeViolations(page, where("wallets, import form"));
    await page.getByRole("button", { name: "Import wallets" }).click();
    await expect(page.getByTestId("import-wallets-form").getByRole("alert")).toContainText("Nothing was added. Row 3: Ethereum addresses are 0x followed by 40");
    if (dir) await page.screenshot({ path: `${dir}/${phone ? 390 : 1440}-wallets-import-refused-dark.jpg`, type: "jpeg", quality: 80 });
    await page.getByLabel("CSV file").setInputFiles(file(`Chain,Address,Label\nEthereum,${e1},Collections – ETH 2\nEthereum,${e2},"Payouts, ETH"\n`));
    await submitAndConfirm(page, () => page.getByRole("button", { name: "Import wallets" }).click(), /2 wallets from the file are listed/);
    await expect(page.getByTestId("wallets-count")).toHaveText(String(before + 2));
    await expect(page.getByTestId("wallet-row").filter({ hasText: "Payouts, ETH" })).toContainText("No transfers read yet");
    if (dir) await page.screenshot({ path: `${dir}/${phone ? 390 : 1440}-wallets-imported-dark.jpg`, type: "jpeg", quality: 80, fullPage: true });
  });

  await test.step("Payment Operations reads the list but cannot change it", async () => {
    await context.clearCookies();
    await signIn(page, "ops@straits-demo.example", info);
    await page.goto("/control/merchant/wallets");
    await expect(page.getByTestId("wallets-admin-note")).toContainText("An Admin");
    await expect(page.getByTestId("add-wallet")).toHaveCount(0);
    await expect(page.getByTestId("import-wallets")).toHaveCount(0);
  });
});
