import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow, settled, signIn, signOut } from "./helpers";
import { MERCHANT_E2E } from "./env";
import { reconciledDemo } from "./setup";

/*
 * App shell (D1, v4 sidebar sections WORKSPACE · ACCOUNTING · SETUP): the midnight left sidebar in the spec's sections, the 56 px top bar, the
 * collapsed 64 px rail, the drawer on a phone; axe 0 and no horizontal overflow, light and dark.
 * CLEARLINE_SHELL_SHOTS=<dir> saves the PR screenshots.
 */
const shots = process.env.CLEARLINE_SHELL_SHOTS;

test("the §9 sidebar and top bar: sections, badge, collapse, drawer, light and dark", async ({ page }, info) => {
  test.setTimeout(300_000);
  await reconciledDemo(page, info);
  await signIn(page, "admin@straits-demo.example", info);
  const phone = info.project.name === "mobile";
  for (const theme of ["light", "dark"] as const) {
    await page.context().addCookies([{ name: "clearline_theme", value: theme, url: MERCHANT_E2E.origin }]);
    await page.goto("/control/merchant/month-end");
    await settled(page);
    const menu = page.getByRole("navigation", { name: "Merchant reconciliation" });
    if (phone) {
      await expect(menu).toBeHidden();
      await expect(async () => { if ((await page.getByTestId("menu-button").getAttribute("aria-expanded")) !== "true") await page.getByTestId("menu-button").click({ timeout: 2_000 }); await expect(menu).toBeVisible({ timeout: 1_000 }); }).toPass({ timeout: 20_000 });
      await page.waitForTimeout(400); // the drawer's slide-in transition
      if (shots) await page.screenshot({ path: `${shots}/shell-390-${theme}-drawer.png` });
      await page.keyboard.press("Escape");
      await expect(menu).toBeHidden();
      await page.getByTestId("menu-button").click();
      await page.getByRole("button", { name: "Close the menu" }).click();
      await expect(menu).toBeHidden();
    } else {
      await expect(menu).toBeVisible();
      await expect(menu.getByRole("link", { name: "Close", exact: true })).toHaveAttribute("aria-current", "page");
      // B359: the mockups' eleven pages in their sections; Close is under "More", which opens by itself on its page
      await expect(menu.getByTestId("nav-more")).toHaveAttribute("open", "");
      for (const label of ["Invoices", "Reports", "Wallets", "Developers"]) await expect(menu.getByRole("link", { name: label, exact: true })).toBeVisible();
      for (const label of ["Overview", "Transactions", "Reconciliation", "Exceptions", "Close", "Batches", "Approvals", "Runs", "Daily report", "Journal", "Posting rules", "Evidence", "Accounting export", "Pilot metrics", "Integrations", "Uploads & mapping", "Settings", "Roles & access", "Access review", "Security", "Notifications", "Get started"])
        await expect(menu.getByRole("link", { name: label, exact: true })).toBeVisible();
      await expect(page.getByTestId("nav-badge-exceptions")).toHaveText(/^\d+$/);
      // B389 (mockup 05-exceptions-dark): the open-exceptions count is quiet text like the other counts, not a red pill
      const exBadge = page.getByTestId("nav-badge-exceptions");
      expect(await exBadge.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe("rgba(0, 0, 0, 0)");
      expect(await exBadge.evaluate((e) => getComputedStyle(e).color)).toBe(await page.getByTestId("nav-count-transactions").evaluate((e) => getComputedStyle(e).color));
      // B237 (mockup 02 sidebar): each list's size beside its name, hidden from the link's name
      for (const item of ["transactions", "invoices", "wallets"]) await expect(page.getByTestId(`nav-count-${item}`)).toHaveText(/^\d{1,3}(,\d{3})*$/);
      await expect(page.getByText("Read-only. Clearline never holds keys or moves funds.")).toBeVisible();
      const bar = await page.getByRole("banner").boundingBox();
      expect(Math.round(bar!.height)).toBe(52); // desktop; a phone may wrap to two rows
      expect(Math.round((await page.locator("#cl-sidebar").boundingBox())!.width)).toBe(224);
    }
    await expect(page.getByTestId("data-as-of")).toBeAttached();
    await expect(page.getByTestId("workspace-sample-tag")).toHaveText("Sample data"); // fictional e2e workspace
    // v4 M3a (B132): the bell in the top bar (01-overview-dark), the member's own unread count
    const bell = page.getByRole("banner").getByTestId("top-bell");
    await expect(bell).toBeVisible();
    await expect(bell).toHaveAccessibleName(/^Notifications, (none|\d+) unread$/);
    await expect(bell).toHaveAttribute("href", "/control/merchant/notifications");
    await expectNoAxeViolations(page, `month-end shell ${theme}`);
    await expectNoOverflow(page, `month-end shell ${theme}`);
    if (shots) await page.screenshot({ path: `${shots}/shell-${phone ? 390 : 1440}-${theme}.png` });
  }
  if (!phone) {
    await page.getByRole("button", { name: "Collapse the menu" }).click();
    expect(Math.round((await page.locator("#cl-sidebar").boundingBox())!.width)).toBe(64);
    await page.reload();
    await expect(page.getByRole("button", { name: "Expand the menu" })).toBeVisible();
    await expectNoAxeViolations(page, "collapsed sidebar");
    if (shots) await page.screenshot({ path: `${shots}/shell-1440-dark-collapsed.png` });
    await page.getByRole("button", { name: "Expand the menu" }).click();
  }
  // the avatar menu holds who is signed in, Notifications, Security and Sign out
  const account = page.getByRole("banner").getByTestId("account-menu");
  await expect(async () => { if (!(await page.getByTestId("signed-in-as").isVisible())) await account.click(); await expect(page.getByTestId("signed-in-as")).toBeVisible({ timeout: 1_000 }); }).toPass({ timeout: 15_000 });
  await expect(page.getByTestId("bell")).toHaveAccessibleName(/^Notifications \d+ unread$/);
  await signOut(page);
});
