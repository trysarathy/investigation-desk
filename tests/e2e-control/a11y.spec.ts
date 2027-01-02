import { expect, test } from "@playwright/test";
import { CONTROL_PAGES, expectNoAxeViolations, horizontalOverflow, paymentIdFor, REDWOOD, signIn } from "./helpers";

/* axe-core on every Control page with 0 violations, and no horizontal overflow at 320, 390, 768 and 1440 px. */

test("the sign-in page has no axe violations and no horizontal overflow", async ({ page }) => {
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/control/sign-in");
    const o = await horizontalOverflow(page);
    expect(o.scroll, `sign-in at ${width}px`).toBeLessThanOrEqual(o.client);
  }
  await page.setViewportSize(test.info().project.use.viewport!);
  await page.goto("/control/sign-in");
  await expectNoAxeViolations(page, "/control/sign-in");
});

test("the sign-in panel ends with the legal line of mockup 08, with no link to a missing page (B399)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/control/sign-in");
  const legal = page.getByTestId("auth-legal");
  await expect(legal).toBeVisible();
  await expect(legal).toHaveText(/^© \d{4} Clearline · Privacy · Security$/);
  await expect(legal.getByRole("link", { name: "Privacy" })).toHaveAttribute("href", "https://clearlineconnect.org/privacy");
  await expect(legal.getByRole("link", { name: "Security" })).toHaveAttribute("href", "https://clearlineconnect.org/security");
  await expect(legal.getByRole("link", { name: "Terms" })).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(legal).toBeHidden(); // the phone band keeps only the name and the headline, like the facts above it
});

for (const who of ["ops@lumen.example", "approver@lumen.example", "viewer@lumen.example"]) {
  test(`every Control page as ${who}: 0 axe violations`, async ({ page }, info) => {
    await signIn(page, who, info);
    const id = await paymentIdFor(page, REDWOOD);
    for (const path of [...CONTROL_PAGES, `/control/payments/${id}`]) {
      await page.goto(path);
      await expect(page.getByTestId("signed-in-as")).toBeVisible();
      await expectNoAxeViolations(page, `${path} as ${who}`);
    }
    await page.goto("/control/payments/pi_does_not_exist");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/not found/i);
    await expectNoAxeViolations(page, "not found");
  });
}

test("no horizontal overflow at 320, 390, 768 and 1440 px", async ({ page }, info) => {
  await signIn(page, "ops@lumen.example", info);
  const id = await paymentIdFor(page, REDWOOD);
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of [...CONTROL_PAGES, `/control/payments/${id}`]) {
      await page.goto(path);
      const o = await horizontalOverflow(page);
      expect(o.scroll, `${path} at ${width}px`).toBeLessThanOrEqual(o.client);
    }
  }
});
