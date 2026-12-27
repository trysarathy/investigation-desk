import { expect, test } from "@playwright/test";
import { resetMerchantDatabase } from "./db";
import { expectNoAxeViolations, expectNoOverflow, nav, settled, signIn, submitAndConfirm } from "./helpers";

/*
 * v4 M3b: Settings in tabs. An Admin reads every tab, saves a matching rule, and finds that change in the audit log
 * under their own name; Finance reads the rules and is offered no audit log. Fictional data only.
 * MERCHANT_SCREENSHOT_DIR=<dir> saves the PR screenshots.
 */
const dir = process.env.MERCHANT_SCREENSHOT_DIR;
const PATH = "/control/merchant/settings";

test("Settings: every tab, a saved rule in the audit log, and what Finance sees", async ({ page, context }, info) => {
  test.setTimeout(240_000);
  const size = info.project.name === "mobile" ? 390 : 1440;
  await resetMerchantDatabase();
  await signIn(page, "admin@straits-demo.example", info);
  await nav(page, "Settings");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Settings");
  await expect(page.getByTestId("settings-org")).toContainText("never holds keys");

  await test.step("saving a rule stays on the tab and lands in the audit log", async () => {
    await page.goto(`${PATH}?tab=rules`);
    await settled(page);
    const sg01 = page.getByRole("article").filter({ hasText: "ENT-SG-01" });
    await sg01.getByLabel("Tolerance cap (entity currency)").fill("4.00");
    await submitAndConfirm(page, () => sg01.getByRole("button", { name: "Save policy for ENT-SG-01" }).click(), /policy of ENT-SG-01 is now revision 2/);
    await expect(page).toHaveURL(/tab=rules/);
    await page.goto(`${PATH}?tab=audit`);
    await expect(page.getByTestId("audit-check")).toContainText("Audit log verified");
    const row = page.getByTestId("audit-row").filter({ hasText: "ENT-SG-01" }).first();
    await expect(row).toContainText("policy");
    await expect(row).not.toContainText("Not a member");
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-audit-csv").click()]);
    expect(download.suggestedFilename()).toMatch(/^clearline-audit-log-.+\.csv$/);
    const file = await (await import("node:fs/promises")).readFile((await download.path())!, "utf8");
    expect(file.split("\r\n")[0]).toBe("seq,at_utc,actor,actor_user_id,source,action,subject_type,subject_id,chain_index,prev_hash,hash,hash_alg");
  });

  await test.step("Entities: Export CSV holds the table's rows (B250)", async () => {
    await page.goto(`${PATH}?tab=entities`);
    await settled(page);
    const shown = await page.getByTestId("entity-row").count();
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-entities-csv").click()]);
    expect(download.suggestedFilename()).toMatch(/^clearline-entities-.+\.csv$/);
    const lines = (await (await import("node:fs/promises")).readFile((await download.path())!, "utf8")).trimEnd().split("\r\n");
    expect(lines[0]).toBe("entity_id,entity,books_in,accounting_system,day_starts_at,utc_offset_minutes,timezone,months_with_payments,first_month,last_month");
    expect(lines.length - 1).toBe(shown);
    expect(lines.some((l) => l.startsWith("ENT-SG-01,") && l.includes("00:00 GMT+8"))).toBe(true);
  });

  for (const [tab, text] of [["org", "Straits Demo"], ["members", "Approve or reject"], ["entities", "GMT+8"], ["rules", "ENT-SG-01"], ["depths", "finalized checkpoint"], ["data", "days"], ["audit", "Audit log verified"]] as const) {
    await test.step(tab, async () => {
      await page.goto(tab === "org" ? PATH : `${PATH}?tab=${tab}`);
      await settled(page);
      await expect(page.locator("main")).toContainText(text);
      await expect(page.getByTestId("settings-tabs").locator('[aria-current="page"]')).toBeInViewport({ ratio: 0.9 }); // on a phone too (its underline overlaps the list border by 1 px)
      for (const theme of ["light", "dark"] as const) {
        await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
        await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)))); // colour transitions done, so axe reads the final colours
        await expectNoAxeViolations(page, `settings ${tab} ${theme} ${size}`);
        await expectNoOverflow(page, `settings ${tab} ${theme} ${size}`);
        if (dir) await page.screenshot({ path: `${dir}/${size}-settings-${tab}-${theme}.jpg`, type: "jpeg", quality: 80, fullPage: true });
      }
    });
  }

  await test.step("Finance reads the rules, and the audit log is neither offered nor opened by its address", async () => {
    await context.clearCookies();
    await signIn(page, "finance@straits-demo.example", info);
    await page.goto(`${PATH}?tab=audit`);
    await expect(page.getByTestId("settings-org")).toBeVisible();
    await expect(page.getByTestId("settings-tabs")).not.toContainText("Audit log");
    await expect(page.getByTestId("audit-check")).toHaveCount(0);
    expect((await page.request.get("/api/control/merchant/exports/audit-log")).status()).toBe(403);
    await page.goto(`${PATH}?tab=entities`);
    await expect(page.getByTestId("export-entities-csv")).toBeVisible(); // Finance exports (B250)
    await page.goto(`${PATH}?tab=rules`);
    await expect(page.getByText("Read-only for Finance").first()).toBeVisible();
    await expect(page.getByRole("button", { name: /Save policy/ })).toHaveCount(0);
  });
});
