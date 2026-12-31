import { expect, type Page } from "@playwright/test";

/**
 * B363/B364/B365: on a phone (600 px or narrower) a list's filter pills fold behind one "Filters" button. Opens them
 * when they are folded; does nothing on a wider screen, where the button is not shown.
 * The choice is made from the screen width, not from whether the button is on the page yet: right after a navigation
 * the page is still streaming in, and an instant "is it there?" check said no and skipped the opening (B365: that is
 * what left the phone steps waiting on a hidden filter). Then it waits for the button, and clicks again until it says
 * it is open, because the first click can land before React has hydrated it.
 */
export async function showFilters(page: Page): Promise<void> {
  if ((page.viewportSize()?.width ?? 1440) > 600) return;
  const toggle = page.getByTestId("phone-filters-toggle");
  await expect(toggle).toBeVisible();
  await expect(async () => {
    if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click({ timeout: 3_000 });
    await expect(toggle).toHaveAttribute("aria-expanded", "true", { timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
}
