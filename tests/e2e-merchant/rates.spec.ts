import { expect, test } from "@playwright/test";
import { resetMerchantDatabase } from "./db";
import { api, download, expectNoAxeViolations, expectNoOverflow, settled, signIn, submitAndConfirm } from "./helpers";

/*
 * v4 P3 (B100): Payment Operations proposes an exchange rate with its source, and an Approver records it. Fictional data.
 * MERCHANT_SCREENSHOT_DIR=<dir> saves the PR screenshots.
 */
const dir = process.env.MERCHANT_SCREENSHOT_DIR, RATES = "/control/merchant/settings?tab=rates";

test("an exchange rate is recorded by two people", async ({ page, context }, info) => {
  test.setTimeout(150_000);
  const phone = info.project.name === "mobile";
  await resetMerchantDatabase();
  const check = async (name: string) => {
    await settled(page);
    await expectNoOverflow(page, `${name} (${info.project.name})`);
    for (const theme of ["dark", "light"] as const) {
      await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
      await expectNoAxeViolations(page, `${name}, ${theme} (${info.project.name})`);
      if (dir) await page.screenshot({ path: `${dir}/${phone ? 390 : 1440}-${name}-${theme}.jpg`, type: "jpeg", quality: 80, fullPage: true });
    }
  };

  await test.step("the maker proposes a rate and its source", async () => {
    await signIn(page, "ops@straits-demo.example", info);
    await page.goto(RATES);
    await settled(page);
    await expect(page.getByTestId("rate-row").first()).toContainText("Fictional Rate Desk");
    await page.getByLabel("Token", { exact: true }).selectOption("USDT");
    await page.getByLabel("SGD for 1 USDT").fill("1.3400");
    await page.getByLabel("Date", { exact: true }).fill("2026-11-10");
    await page.getByLabel("Where the rate is from").fill("Fictional Bank, closing price");
    await submitAndConfirm(page, () => page.getByRole("button", { name: "Send for approval" }).click(), /Sent for approval/);
    await expect(page.getByTestId("rates-waiting")).toContainText("1 USDT = 1.3400 SGD");
    await expect(page.getByTestId("rate-row").filter({ hasText: "Fictional Bank" })).toHaveCount(0);
    await expect(page.getByTestId("export-rates-csv")).toHaveCount(0); // B163: Payment Operations does not export
    expect((await api(page, "GET", "/api/control/merchant/exports/rates")).status()).toBe(403);
    await check("rates-settings");
  });

  await test.step("a different person approves it, and only then is it recorded", async () => {
    await context.clearCookies();
    await signIn(page, "approver@straits-demo.example", info);
    await page.goto("/control/merchant/approvals");
    await expect(page.getByTestId("rate-request")).toContainText("1 USDT = 1.3400 SGD");
    await expect(page.getByTestId("rate-request")).toContainText("Fictional Bank, closing price");
    await check("rates-approval");
    const req = page.getByTestId("approval-request").first();
    await req.getByLabel("Reason for your decision").fill("Checked against the bank's page.");
    await req.getByRole("button", { name: "Approve version 1" }).click();
    await expect(page.getByRole("status").filter({ hasText: /Approved rate version 1/ }).first()).toBeVisible({ timeout: 30_000 });
    await page.goto(RATES);
    await settled(page);
    await expect(page.getByTestId("rates-waiting")).toHaveCount(0);
    await expect(page.getByTestId("rate-row").filter({ hasText: "Fictional Bank" })).toHaveCount(1);
  });

  await test.step("the Approver exports the recorded rates the table shows (B163)", async () => {
    const shown = await page.getByTestId("rate-row").count();
    const d = await download(page, () => page.getByTestId("export-rates-csv").click());
    expect(d.name).toMatch(/^clearline-exchange-rates-.+\.csv$/);
    const lines = d.bytes.toString("utf8").trimEnd().split("\r\n");
    expect(lines[0]).toBe("observed_at_utc,token,currency,rate,source,entity_id,entity");
    expect(lines.length - 1).toBe(shown);
    expect(lines.filter((l) => l.includes("Fictional Bank"))).toHaveLength(1);
    await check("rates-export");
  });
});
