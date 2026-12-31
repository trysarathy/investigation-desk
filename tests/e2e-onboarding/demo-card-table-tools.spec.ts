import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow } from "../e2e-merchant/helpers";
import { ensureSampleCompany } from "./sample-company";
import { serverErrorsSince, serverErrorMark } from "./server-errors";

/*
 * B346 (mockup 07-developers-dark: a card's contents keep the card's inset): in the demo workspace's Developers, the
 * search box and "Columns" of each table inside a card keep at least 12 px from the card's border, and the row count
 * sits just left of "Columns" on the same line (at 1440 px right beside it); on a phone the search box takes its own line above them (before B346: both buttons touched the card's border and "3 rows" floated in the middle).
 * Desktop 1440 and phone 390, both themes: axe clean, no sideways scroll. DEMO_SCREENSHOT_DIR=<dir> saves screenshots.
 */
const dir = process.env.DEMO_SCREENSHOT_DIR;
test.beforeAll(ensureSampleCompany);
let mark = 0;
test.beforeEach(async () => { mark = await serverErrorMark(); });
test.afterEach(async () => { expect(await serverErrorsSince(mark), "the server threw no error while the demo was read").toEqual([]); });

test("demo Developers: a card's table tools keep the card's inset, as mockup 07", async ({ page }, info) => {
  test.setTimeout(240_000);
  const size = info.project.name === "mobile" ? 390 : 1440;
  await page.goto("/control/sign-in");
  await page.getByTestId("demo-card").getByRole("link", { name: "Open demo" }).click();
  await expect(page).toHaveURL(/\/control\/merchant(\/overview)?$/);
  // let the Overview finish streaming first: leaving mid-render aborts its response, which the server logs as an error
  await page.waitForLoadState("load");
  await page.goto("/control/merchant/developers");
  await expect(page.getByTestId("api-keys-card")).toBeVisible({ timeout: 60_000 });
  await page.waitForLoadState("load");
  for (const title of ["API keys", "Webhook endpoints", "Recent deliveries"]) {
    const card = page.locator("section").filter({ has: page.getByRole("heading", { level: 2, name: new RegExp(`^${title}`) }) }).first();
    await card.scrollIntoViewIfNeeded();
    const box = (await card.boundingBox())!;
    const tools = card.locator("[data-dt-tools]").first();
    const search = (await tools.getByRole("searchbox").boundingBox())!;
    const columns = (await tools.getByRole("button", { name: "Columns" }).boundingBox())!;
    const count = (await tools.locator("[data-dt-count]").boundingBox())!;
    expect(search.x - box.x, `${title}: the search box keeps the card's inset`).toBeGreaterThanOrEqual(12);
    expect(box.x + box.width - (columns.x + columns.width), `${title}: Columns keeps the card's inset`).toBeGreaterThanOrEqual(12);
    expect(columns.x - (count.x + count.width), `${title}: the row count sits left of Columns`).toBeGreaterThanOrEqual(0);
    if (size === 1440) expect(columns.x - (count.x + count.width), `${title}: the row count sits beside Columns`).toBeLessThanOrEqual(16);
    expect(Math.abs((count.y + count.height / 2) - (columns.y + columns.height / 2)), `${title}: the count and Columns on one line`).toBeLessThanOrEqual(4);
    if (size === 390) expect(search.y + search.height, `${title}: on a phone the search box has its own line`).toBeLessThanOrEqual(columns.y);
  }
  for (const theme of ["dark", "light"]) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await expectNoAxeViolations(page, `demo developers card tools, ${theme}`);
    await expectNoOverflow(page, `demo developers card tools, ${theme}`);
    if (dir) await page.screenshot({ path: `${dir}/${size}-demo-developers-card-tools-${theme}.png`, fullPage: true });
  }
});
