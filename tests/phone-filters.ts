import type { Page } from "@playwright/test";

/**
 * B363/B364: on a phone a list's filter pills fold behind one "Filters" button. Opens them when they are folded;
 * does nothing on a wide screen, where the button is not shown.
 */
export async function showFilters(page: Page): Promise<void> {
  const toggle = page.getByTestId("phone-filters-toggle");
  if ((await toggle.count()) === 0 || !(await toggle.isVisible())) return;
  if ((await toggle.getAttribute("aria-expanded")) === "false") await toggle.click();
}
