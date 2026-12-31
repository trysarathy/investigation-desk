import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow } from "../e2e-merchant/helpers";
import { ensureSampleCompany } from "./sample-company";
import { serverErrorsSince, serverErrorMark } from "./server-errors";

/*
 * B350 (mockup 02-transactions-dark: one search box ("Hash, address, counterparty, invoice"; B353: that full hint, whole) opens the filter row and
 * the table starts under it): in the demo workspace Transactions has one search box on the page, the table has no
 * tools row with a second "Filter the payments shown" box above it, and the box finds a matched payment by the
 * customer its From column names, across every page of payments (the search runs on the server). Dark and light at
 * 1440 px, the phone at 390 px; axe and no sideways scroll. DEMO_SCREENSHOT_DIR=<dir> saves screenshots.
 */
const dir = process.env.DEMO_SCREENSHOT_DIR;
test.beforeAll(ensureSampleCompany);
let mark = 0;
test.beforeEach(async () => { mark = await serverErrorMark(); });
test.afterEach(async () => { expect(await serverErrorsSince(mark), "the server threw no error while the demo was read").toEqual([]); });

test("demo Transactions: one search box, and it finds a payment by its customer, as mockup 02", async ({ page }, info) => {
  test.setTimeout(240_000);
  const phone = info.project.name === "mobile";
  await page.goto("/control/sign-in");
  await page.getByTestId("demo-card").getByRole("link", { name: "Open demo" }).click();
  await expect(page).toHaveURL(/\/control\/merchant(\/overview)?$/);
  // B289: let the Overview finish streaming before leaving it
  await page.waitForLoadState("load");
  await page.goto("/control/merchant/payments");
  await page.waitForLoadState("load");
  const search = page.getByRole("searchbox", { name: "Search invoice, tx hash, deposit address or customer" });
  await expect(search).toBeVisible();
  await expect(search).toHaveAttribute("placeholder", "Hash, address, counterparty, invoice");
  if (!phone) {
    // B353: the whole hint shows (its text is narrower than the box's content area), and the filter row is still one row
    const fit = await search.evaluate((el: HTMLInputElement) => {
      const cs = getComputedStyle(el);
      const ctx = document.createElement("canvas").getContext("2d")!;
      ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const room = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      return { text: ctx.measureText(el.placeholder).width, room };
    });
    expect(fit.text, "the whole search hint fits in the box").toBeLessThanOrEqual(fit.room);
    const top = (await search.boundingBox())!.y;
    const apply = (await page.getByRole("button", { name: "Apply filters" }).boundingBox())!;
    expect(Math.abs(apply.y - top), "Apply filters is on the same row as the search box").toBeLessThan(4);
    expect(apply.height, "Apply filters is on one line").toBeLessThan(40);
  }
  expect(await page.getByRole("searchbox").count(), "one search box on the page").toBe(1);
  await expect(page.locator("[data-dt-tools]"), "no tools row with a second box above the table").toHaveCount(0);
  for (const theme of ["dark", "light"]) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await expectNoAxeViolations(page, `demo transactions search, ${theme}`);
    await expectNoOverflow(page, `demo transactions search, ${theme}`);
    if (dir) await page.screenshot({ path: `${dir}/${phone ? 390 : 1440}-demo-transactions-search-${theme}.jpg`, type: "jpeg", quality: 80, fullPage: phone });
  }
  // a customer the From column names (B224), searched by a part of its name in another case
  const payer = (await page.getByTestId("payment-from-payer").first().innerText()).split(" (")[0].trim();
  expect(payer, "the demo names at least one customer in the From column").not.toBe("");
  const before = /^(\d+) of (\d+) payments/.exec((await page.getByTestId("payments-count").innerText()) ?? "");
  expect(before).not.toBeNull();
  const word = payer.split(/\s+/)[0];
  await search.fill(word.toUpperCase());
  // B364: on a phone "Apply filters" is folded away with the pills; Enter in the search box still sends the form
  if (phone) await search.press("Enter"); else await page.getByRole("button", { name: "Apply filters" }).click();
  await page.waitForLoadState("load");
  await expect(page).toHaveURL(/[?&]search=/);
  const after = /^(\d+) of (\d+) payments/.exec((await page.getByTestId("payments-count").innerText()) ?? "");
  expect(after).not.toBeNull();
  expect(Number(after![1]), "the search found the customer's payments").toBeGreaterThan(0);
  expect(Number(after![1]), "and narrowed the list").toBeLessThan(Number(before![1]));
  await expect(page.getByTestId("payment-from-payer").filter({ hasText: word }).first()).toBeVisible();
});
