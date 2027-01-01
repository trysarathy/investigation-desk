import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow } from "../e2e-merchant/helpers";
import { ensureSampleCompany } from "./sample-company";

/*
 * Walk of the demo's Close page (no mockup; shell of 01-overview-dark) in both themes, desktop and phone: no sideways
 * scroll of the page, axe 0, and every table region on it scrolls inside itself rather than pushing the page.
 * DEMO_SCREENSHOT_DIR=<dir> saves full-page screenshots.
 */
const dir = process.env.DEMO_SCREENSHOT_DIR;
test.beforeAll(ensureSampleCompany);

async function openDemo(page: Page) {
  await page.goto("/control/sign-in");
  await page.getByTestId("demo-card").getByRole("link", { name: "Open demo" }).click();
  await expect(page).toHaveURL(/\/control\/merchant(\/overview)?$/);
  await page.waitForLoadState("load");
}

test("demo Close page reads in both themes with no sideways scroll", async ({ page }, info) => {
  await openDemo(page);
  await page.goto("/control/merchant/month-end");
  await page.waitForLoadState("load");
  await expect(page.getByTestId("close-cockpit")).toBeVisible();
  // B374: a status badge that may wrap breaks between words only. On a phone, "Needs attention" squeezed its Status
  // column until "Needs review" stood one or two letters a line, so each row was several times its height.
  const split = await page.getByTestId("needs-attention").locator("[data-status] > span").evaluateAll((els) => els.flatMap((el) => {
    const words = (el.textContent ?? "").trim().split(/\s+/).length;
    const lines = Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight));
    return lines > words ? [`${el.textContent}: ${lines} lines for ${words} words`] : [];
  }));
  expect(split, "Needs attention status words split inside a word").toEqual([]);
  for (const theme of ["dark", "light"]) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    // buttons fade their colours (control.module.css); read them once the fade has ended, not half way between themes
    await page.waitForTimeout(600);
    await expectNoOverflow(page, `Close (${theme})`);
    await expectNoAxeViolations(page, `Close (${theme})`);
    if (dir) await page.screenshot({ path: `${dir}/close-${info.project.name}-${theme}.png`, fullPage: true });
  }
});
