import { expect, test } from "@playwright/test";
import { resetMerchantDatabase } from "./db";
import { expectNoAxeViolations, expectNoOverflow, settled, signIn, submitAndConfirm } from "./helpers";

/*
 * v4 (B134): an Admin raises a network's confirmation depth in Settings > Confirmation depths; the table above shows
 * the new depth. A depth below the network's minimum is refused before anything is sent. Anyone else sees it read-only.
 * Fictional data. MERCHANT_SCREENSHOT_DIR=<dir> saves the PR screenshots.
 */
const dir = process.env.MERCHANT_SCREENSHOT_DIR, DEPTHS = "/control/merchant/settings?tab=depths";

test("an Admin raises a confirmation depth and the depth table uses it", async ({ page, context }, info) => {
  test.setTimeout(150_000);
  const phone = info.project.name === "mobile";
  await resetMerchantDatabase();

  await test.step("someone who is not an Admin sees the depths, not the form", async () => {
    await signIn(page, "ops@straits-demo.example", info);
    await page.goto(DEPTHS);
    await settled(page);
    await expect(page.getByTestId("depth-table")).toContainText("12 blocks");
    await expect(page.getByTestId("own-depths")).toContainText("Your Admin sets this.");
    await expect(page.locator("[data-testid^=depth-form-]")).toHaveCount(0);
  });

  await test.step("the Admin raises Ethereum's depth", async () => {
    await context.clearCookies();
    await signIn(page, "admin@straits-demo.example", info);
    await page.goto(DEPTHS);
    await settled(page);
    const form = page.getByTestId("depth-form-ethereum");
    const input = form.getByRole("textbox");
    await input.fill("5");
    await form.getByRole("button", { name: "Save depth for Ethereum" }).click();
    await expect(form).toContainText("Ethereum needs at least 12 blocks.");
    await input.fill("40");
    await submitAndConfirm(page, () => form.getByRole("button", { name: "Save depth for Ethereum" }).click(), /Saved: Ethereum now waits for 40 blocks/);
    await page.reload();
    await settled(page);
    await expect(page.getByTestId("depth-table")).toContainText("40 blocks");
    await expect(page.getByTestId("own-depths")).toContainText("Yours40 blocks");
    await expectNoOverflow(page, `depths (${info.project.name})`);
    for (const theme of ["dark", "light"] as const) {
      await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
      await expectNoAxeViolations(page, `depths, ${theme} (${info.project.name})`);
      if (dir) await page.screenshot({ path: `${dir}/${phone ? 390 : 1440}-depths-${theme}.jpg`, type: "jpeg", quality: 80, fullPage: true });
    }
  });
});
