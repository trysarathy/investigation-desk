import { expect, test } from "@playwright/test";
import { resetMerchantDatabase } from "./db";
import { expectNoAxeViolations, expectNoOverflow, settled, signIn, submitAndConfirm } from "./helpers";

/*
 * v4 M2 (B108): an Admin sets an entity's exception age targets in Settings, Matching rules; the Exceptions screen
 * uses them. Anyone else sees them read-only. Fictional data. MERCHANT_SCREENSHOT_DIR=<dir> saves the PR screenshots.
 */
const dir = process.env.MERCHANT_SCREENSHOT_DIR, RULES = "/control/merchant/settings?tab=rules";

test("an Admin sets exception age targets and the Exceptions screen uses them", async ({ page, context }, info) => {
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

  await test.step("someone who is not an Admin sees the targets, not the form", async () => {
    await signIn(page, "ops@straits-demo.example", info);
    await page.goto(RULES);
    await settled(page);
    await expect(page.getByTestId("age-targets").first()).toContainText("Underpayments3 days");
    await expect(page.getByTestId("age-targets-settings")).toContainText("Your Admin sets these.");
    await expect(page.locator("[data-testid^=age-targets-form-]")).toHaveCount(0);
  });

  await test.step("the Admin saves new targets for one entity", async () => {
    await context.clearCookies();
    await signIn(page, "admin@straits-demo.example", info);
    await page.goto(RULES);
    await settled(page);
    const form = page.getByTestId("age-targets-form-ENT-SG-01");
    await form.getByLabel("Underpayments (days)").fill("0");
    await form.getByRole("button", { name: "Save age targets for ENT-SG-01" }).click();
    await expect(form).toContainText("Each age target is a whole number of days from 1 to 90.");
    await form.getByLabel("Underpayments (days)").fill("1");
    await form.getByLabel("Unidentified payments (days)").fill("2");
    await form.getByLabel("Every other type (days)").fill("1");
    await submitAndConfirm(page, () => form.getByRole("button", { name: "Save age targets for ENT-SG-01" }).click(), /Saved: the age targets of ENT-SG-01/);
    await page.reload();
    await settled(page);
    await expect(page.getByTestId("age-targets").first()).toContainText("Underpayments1 day");
    await check("age-targets-settings");
  });

  await test.step("the Exceptions screen says the targets differ by entity", async () => {
    await page.goto("/control/merchant/exceptions");
    await settled(page);
    await expect(page.getByTestId("age-targets")).toContainText("Age targets differ by entity");
    await check("age-targets-exceptions");
  });
});
