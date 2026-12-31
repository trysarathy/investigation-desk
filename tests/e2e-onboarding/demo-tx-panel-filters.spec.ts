import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow } from "../e2e-merchant/helpers";
import { ensureSampleCompany } from "./sample-company";
import { serverErrorsSince, serverErrorMark } from "./server-errors";

/*
 * B344 (mockup 03-transaction-detail-dark: with a payment open the filter row stays short, so the table starts high):
 * in the demo workspace at 1440 px, with a payment's panel open, the filter pills and "View" / "Columns" take two lines
 * (before B344: three, the filters on two and View / Columns alone on a third). The filters are still one search form
 * the browser can find, "+ Filter" opens under the row and stays on the screen, and a chosen chain still applies.
 * Both themes and the phone: axe clean, no sideways scroll. DEMO_SCREENSHOT_DIR=<dir> saves screenshots.
 */
const dir = process.env.DEMO_SCREENSHOT_DIR;
test.beforeAll(ensureSampleCompany);
let mark = 0;
test.beforeEach(async () => { mark = await serverErrorMark(); });
test.afterEach(async () => { expect(await serverErrorsSince(mark), "the server threw no error while the demo was read").toEqual([]); });

test("demo Transactions with a payment open: the filters take two lines, not three", async ({ page }, info) => {
  test.setTimeout(240_000);
  const size = info.project.name === "mobile" ? 390 : 1440;
  await page.goto("/control/sign-in");
  await page.getByTestId("demo-card").getByRole("link", { name: "Open demo" }).click();
  await expect(page).toHaveURL(/\/control\/merchant(\/overview)?$/);
  await page.waitForLoadState("load");
  await page.goto("/control/merchant/payments");
  const href = await page.locator("main a[href*='open=']").first().getAttribute("href");
  expect(href, "the demo lists a payment").toBeTruthy();
  await page.goto(href!);
  await expect(page.getByTestId("tx-panel")).toBeVisible();
  await page.waitForLoadState("load");
  const row = page.getByTestId("tx-toolbar-row");
  if (size === 1440) {
    await expect(row.getByRole("button", { name: "Columns" })).toBeVisible();
    const lines = await row.evaluate((r) => {
      const items = [...r.querySelectorAll(":scope > form > *, :scope > [data-testid='tx-view-columns'] > *")]
        .filter((el) => el instanceof HTMLElement && el.offsetParent !== null && el.getBoundingClientRect().height > 0);
      return new Set(items.map((el) => Math.round(el.getBoundingClientRect().top))).size;
    });
    expect(lines, "filters, View and Columns on two lines beside the panel").toBeLessThanOrEqual(2);
    // the filter form is still a search landmark for assistive technology (Chrome's own accessibility tree)
    const cdp = await page.context().newCDPSession(page);
    const { nodes } = await cdp.send("Accessibility.getFullAXTree") as { nodes: { role?: { value?: string }; name?: { value?: string } }[] };
    expect(nodes.some((n) => n.role?.value === "search" && n.name?.value === "Filter payments"), "a search landmark named Filter payments").toBe(true);
    // "+ Filter" opens under the whole row and stays on the screen, left of the panel
    await row.getByText("+ Filter").click();
    const more = page.getByTestId("tx-more-filters").getByLabel("Entity");
    await expect(more).toBeVisible();
    const panelBox = (await page.getByTestId("tx-panel").boundingBox())!;
    const opened = (await page.getByTestId("tx-more-filters").locator("summary + div").boundingBox())!;
    const rowBox = (await row.boundingBox())!;
    expect(opened.y, "the + Filter panel opens under the row").toBeGreaterThanOrEqual(rowBox.y + rowBox.height - 1);
    expect(opened.x + opened.width, "the + Filter panel stays left of the payment panel").toBeLessThanOrEqual(panelBox.x + 1);
    await row.getByText("+ Filter").click();
  }
  for (const theme of ["dark", "light"]) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await expectNoAxeViolations(page, `demo transactions panel filters, ${theme}`);
    await expectNoOverflow(page, `demo transactions panel filters, ${theme}`);
    if (dir) await page.screenshot({ path: `${dir}/${size}-demo-tx-panel-filters-${theme}.png` });
  }
  if (size === 1440) {
    // still a real submit: a chosen chain applies and shows as a chip
    await row.getByLabel("Chain").selectOption({ index: 1 });
    await row.getByRole("button", { name: "Apply filters" }).click();
    await expect(page.getByTestId("tx-filter-chips")).toBeVisible();
  }
});
