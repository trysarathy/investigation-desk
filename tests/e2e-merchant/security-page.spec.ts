import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow, shot } from "./helpers";

/* Platform plan E4: the public /security page, signed out, on the real server (pilot gate, CSP, Control theme). */
test("/security: public, says what is not in place, has a report address, no overflow, no axe violation", async ({ page }, info) => {
  await page.context().clearCookies();
  const r = await page.goto("/security");
  expect(r?.status()).toBe(200);
  await expect(page).toHaveURL(/\/security$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Security");
  await expect(page.getByTestId("security-not-yet")).toContainText("No SOC 2 report");
  await expect(page.getByRole("link", { name: "aashmiin@gmail.com" })).toHaveAttribute("href", "mailto:aashmiin@gmail.com");
  await expectNoOverflow(page, "/security");
  await expectNoAxeViolations(page, "/security");
  await shot(page, info, "e4-security-page");
});
