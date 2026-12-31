import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow } from "../e2e-merchant/helpers";
import { ensureSampleCompany } from "./sample-company";
import { serverErrorsSince, serverErrorMark } from "./server-errors";

/*
 * B335 (mockup 02-transactions-dark shows each customer whole, "Lumen Retail"): in the demo workspace at 1440 px every
 * customer name on Invoices is whole on one line (before B335 "Coralquay Nine (sample)" showed as "Coralquay Nin…"),
 * and the list still needs no sideways scroll in its card (B285). Phone (390 px): nothing overflows the screen and a
 * name that is cut keeps the whole name in its title. DEMO_SCREENSHOT_DIR=<dir> saves screenshots.
 */
const dir = process.env.DEMO_SCREENSHOT_DIR;
test.beforeAll(ensureSampleCompany);
let mark = 0;
test.beforeEach(async () => { mark = await serverErrorMark(); });
test.afterEach(async () => { expect(await serverErrorsSince(mark), "the server threw no error while the demo was read").toEqual([]); });

test("demo Invoices: every customer is whole at 1440 px, as mockup 02", async ({ page }, info) => {
  test.setTimeout(240_000);
  const size = info.project.name === "mobile" ? 390 : 1440;
  await page.goto("/control/sign-in");
  await page.getByTestId("demo-card").getByRole("link", { name: "Open demo" }).click();
  await expect(page).toHaveURL(/\/control\/merchant(\/overview)?$/);
  await page.waitForLoadState("load");
  await page.goto("/control/merchant/invoices");
  const names = page.getByTestId("invoice-customer");
  await expect(names.first()).toBeVisible();
  await page.waitForLoadState("load");
  expect(await names.count(), "the demo's invoices name their customer").toBeGreaterThan(0);
  const look = () => names.evaluateAll((els) => els.map((el) => ({ text: el.textContent ?? "", title: el.getAttribute("title"), cut: el.scrollWidth > el.clientWidth + 1, tall: el.getBoundingClientRect().height > 24 })));
  for (const theme of ["dark", "light"]) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    // the buttons fade their colours (--cl-dur); axe reads the settled theme, not a colour half way through the fade
    await page.waitForTimeout(500);
    const all = await look();
    expect(all.filter((n) => n.tall).map((n) => n.text), `a customer on more than one line (${theme})`).toEqual([]);
    expect(all.filter((n) => n.cut && n.title !== n.text).map((n) => n.text), `a cut customer keeps its full name on hover (${theme})`).toEqual([]);
    if (size === 1440) {
      expect(all.filter((n) => n.cut).map((n) => n.text), `every demo customer is whole at 1440 px (${theme})`).toEqual([]);
      const box = page.getByRole("columnheader", { name: "Next", exact: true }).first().locator("xpath=ancestor::div[contains(@class,'scroller')][1]");
      expect(await box.evaluate((el) => el.scrollWidth - el.clientWidth), `Invoices (${theme}) needs no sideways scroll at 1440 px`).toBeLessThanOrEqual(0);
    }
    await expectNoAxeViolations(page, `demo invoices customer, ${theme}`);
    await expectNoOverflow(page, `demo invoices customer, ${theme}`);
    if (dir) await page.screenshot({ path: `${dir}/${size}-demo-invoices-customer-${theme}.jpg`, type: "jpeg", quality: 80, fullPage: size !== 1440 });
  }
});
