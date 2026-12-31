import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow } from "../e2e-merchant/helpers";
import { ensureSampleCompany } from "./sample-company";
import { serverErrorsSince, serverErrorMark } from "./server-errors";

/*
 * B359 (mockups 01–07: the sidebar lists Overview, Transactions, Invoices, Reconciliation, Exceptions · Journal,
 * Reports, Integrations · Wallets, Developers, Settings). In the demo workspace those pages are in their sections and
 * every other page the visitor may open sits under a closed "More" group, so at 1440 × 900 the whole menu down to
 * Settings fits without scrolling (before B359: 20 links, Developers half off the screen). On one of the folded pages
 * "More" is open and that page is marked current. Phone: the same menu in the drawer. Both themes: axe clean, no
 * sideways scroll. DEMO_SCREENSHOT_DIR=<dir> saves screenshots.
 */
const dir = process.env.DEMO_SCREENSHOT_DIR;
const SHOWN = ["Overview", "Transactions", "Invoices", "Reconciliation", "Exceptions", "Journal", "Reports", "Integrations", "Wallets", "Developers", "Settings"];
test.beforeAll(ensureSampleCompany);
let mark = 0;
test.beforeEach(async () => { mark = await serverErrorMark(); });
test.afterEach(async () => { expect(await serverErrorsSince(mark), "the server threw no error while the demo was read").toEqual([]); });

test("demo sidebar: the mockups' pages, the rest under More (B359)", async ({ page }, info) => {
  test.setTimeout(240_000);
  const phone = info.project.name === "mobile";
  const size = phone ? 390 : 1440;
  await page.goto("/control/sign-in");
  await page.getByTestId("demo-card").getByRole("link", { name: "Open demo" }).click();
  await expect(page).toHaveURL(/\/control\/merchant(\/overview)?$/);
  await page.waitForLoadState("load");
  const menu = page.getByRole("navigation", { name: "Merchant reconciliation" });
  const openDrawer = async () => {
    if (!phone) return;
    await expect(async () => { if ((await page.getByTestId("menu-button").getAttribute("aria-expanded")) !== "true") await page.getByTestId("menu-button").click({ timeout: 2_000 }); await expect(menu).toBeVisible({ timeout: 1_000 }); }).toPass({ timeout: 20_000 });
  };
  await openDrawer();
  const more = menu.getByTestId("nav-more");
  await expect(more).not.toHaveAttribute("open", "");
  for (const label of SHOWN) await expect(menu.getByRole("link", { name: label, exact: true }), `${label} is in plain view`).toBeVisible();
  await expect(menu.getByRole("link", { name: "Runs", exact: true }), "a folded page is hidden until More opens").toBeHidden();
  if (!phone) {
    const settings = (await menu.getByRole("link", { name: "Settings", exact: true }).boundingBox())!;
    expect(settings.y + settings.height, "the menu down to Settings fits a 900 px screen").toBeLessThanOrEqual(900);
  }
  await more.locator("summary").click();
  await expect(more).toHaveAttribute("open", "");
  await expect(menu.getByRole("link", { name: "Runs", exact: true })).toBeVisible();
  for (const theme of ["dark", "light"]) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await expectNoAxeViolations(page, `demo sidebar, More open, ${theme}`);
    await expectNoOverflow(page, `demo sidebar, More open, ${theme}`);
    if (dir) await page.screenshot({ path: `${dir}/${size}-demo-sidebar-more-${theme}.png` });
  }
  // on a folded page, More is open by itself and the page is marked current
  await menu.getByRole("link", { name: "Runs", exact: true }).click();
  await expect(page).toHaveURL(/\/control\/merchant\/runs$/);
  await page.waitForLoadState("load");
  await openDrawer();
  await expect(menu.getByTestId("nav-more")).toHaveAttribute("open", "");
  await expect(menu.getByRole("link", { name: "Runs", exact: true })).toHaveAttribute("aria-current", "page");
  await expectNoAxeViolations(page, "demo sidebar on a folded page");
  await expectNoOverflow(page, "demo sidebar on a folded page");
  if (dir) await page.screenshot({ path: `${dir}/${size}-demo-sidebar-more-runs.png` });
});
