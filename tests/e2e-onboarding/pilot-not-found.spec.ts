import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow } from "../e2e-merchant/helpers";
import { ensureSampleCompany } from "./sample-company";

/*
 * B371: on the pilot (the live app) an address that matches no page, in the demo workspace or signed out, answers 404
 * with Control's plain "Not found" and a link to the overview, never the legacy app's "Case not found / Back to the
 * queue". /control/merchant/transactions is the address a visitor guesses from the sidebar's "Transactions".
 */
test.beforeAll(ensureSampleCompany);

test("pilot: an unknown address is a plain Not found", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto("/control/sign-in");
  await page.getByTestId("demo-card").getByRole("link", { name: "Open demo" }).click();
  await page.waitForLoadState("load");
  for (const path of ["/control/merchant/transactions", "/control/no-such-page"]) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(404);
    await expect(page.getByRole("heading", { level: 1, name: "Not found" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Go to the overview" })).toHaveAttribute("href", "/control");
    await expect(page.getByText("Case not found")).toHaveCount(0);
    await expect(page.getByText("Back to the queue")).toHaveCount(0);
    await expectNoOverflow(page, `not found ${path}`);
    await expectNoAxeViolations(page, `not found ${path}`);
  }
  await page.getByRole("link", { name: "Go to the overview" }).click();
  await expect(page).toHaveURL(/\/control\/merchant(\/overview)?$/);
});
