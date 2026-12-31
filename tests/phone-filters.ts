import { expect, type Page } from "@playwright/test";

/**
 * B363/B364: on a phone a list's filter pills fold behind one "Filters" button. Opens them when they are folded;
 * does nothing on a wide screen, where the button is not shown. Right after a navigation the first click can land
 * before React has hydrated the button, so it clicks again until the button says it is open.
 */
export async function showFilters(page: Page): Promise<void> {
  const toggle = page.getByTestId("phone-filters-toggle");
  if ((await toggle.count()) === 0 || !(await toggle.isVisible())) return;
  await expect(async () => {
    if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click({ timeout: 3_000 });
    await expect(toggle).toHaveAttribute("aria-expanded", "true", { timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
}
