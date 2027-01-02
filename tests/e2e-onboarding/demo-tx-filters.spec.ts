import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow } from "../e2e-merchant/helpers";
import { ensureSampleCompany } from "./sample-company";
import { serverErrorsSince, serverErrorMark } from "./server-errors";

/*
 * B332 (mockup 02-transactions-dark: one filter row, search and pills of one height, no big blue button): in the demo
 * workspace at 1440 px "Apply filters" sits on the same row as the search box and the Chain / Token pills, as a bordered
 * pill of the same height, and the search box is as tall as the pills. Before B332 the button was a solid blue button
 * on a second line and the search box was 40 px beside 36 px pills. Phone (390 px): the row wraps, nothing overflows.
 * DEMO_SCREENSHOT_DIR=<dir> saves screenshots.
 */
const dir = process.env.DEMO_SCREENSHOT_DIR;
test.beforeAll(ensureSampleCompany);
let mark = 0;
test.beforeEach(async () => { mark = await serverErrorMark(); });
test.afterEach(async () => { expect(await serverErrorsSince(mark), "the server threw no error while the demo was read").toEqual([]); });

test("demo Transactions: the filters are one row of one height, as mockup 02", async ({ page }, info) => {
  test.setTimeout(240_000);
  const size = info.project.name === "mobile" ? 390 : 1440;
  await page.goto("/control/sign-in");
  await page.getByTestId("demo-card").getByRole("link", { name: "Open demo" }).click();
  await expect(page).toHaveURL(/\/control\/merchant(\/overview)?$/);
  await page.waitForLoadState("load");
  await page.goto("/control/merchant/payments");
  const bar = page.getByTestId("tx-toolbar");
  const apply = bar.getByRole("button", { name: "Apply filters" });
  const toggle = page.getByTestId("phone-filters-toggle");
  if (size === 390) {
    // B364 (as B363 for Exceptions): on a phone the pills fold behind one "Filters" button, the search box stays first
    await expect(bar.getByRole("searchbox")).toBeVisible();
    await expect(bar.getByLabel("Chain")).toBeHidden();
    await expect(apply).toBeHidden();
    await expect(toggle).toHaveText("Filters");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    const sb = (await bar.getByRole("searchbox").boundingBox())!, tb = (await toggle.boundingBox())!;
    expect(sb.y, "the search box sits above the Filters button").toBeLessThan(tb.y);
    for (const theme of ["dark", "light"]) {
      await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
      await expectNoAxeViolations(page, `demo transactions filters folded, ${theme}`);
      await expectNoOverflow(page, `demo transactions filters folded, ${theme}`);
      if (dir) await page.screenshot({ path: `${dir}/${size}-demo-tx-filters-folded-${theme}.jpg`, type: "jpeg", quality: 80 });
    }
    await toggle.click();
    await expect(toggle).toHaveText("Hide filters");
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
  } else {
    await expect(toggle).toBeHidden();
  }
  await expect(apply).toBeVisible();
  await page.waitForLoadState("load");
  const search = (await bar.getByRole("searchbox").boundingBox())!;
  const chain = (await bar.getByLabel("Chain").locator("xpath=..").boundingBox())!;
  const button = (await apply.boundingBox())!;
  expect(Math.abs(search.height - chain.height), "the search box is as tall as the Chain pill").toBeLessThanOrEqual(1);
  expect(Math.abs(button.height - chain.height), "Apply filters is as tall as the Chain pill").toBeLessThanOrEqual(1);
  if (size === 1440) {
    expect(Math.abs(button.y - chain.y), "Apply filters is on the same row as the pills at 1440 px").toBeLessThanOrEqual(1);
    expect(Math.abs(search.y - chain.y), "the search box lines up with the pills").toBeLessThanOrEqual(1);
  }
  const box = bar.getByRole("searchbox");
  expect(await box.evaluate((el: HTMLInputElement) => { const c = document.createElement("canvas").getContext("2d")!; const st = getComputedStyle(el);
    c.font = `${st.fontSize} ${st.fontFamily}`; return c.measureText(el.placeholder).width <= el.clientWidth - parseFloat(st.paddingLeft) - parseFloat(st.paddingRight); }),
  "the search hint is shown whole").toBe(true);
  // B412 (mockup 02 "Token: Any ▾"): each pill reads "Label: choice ▾", no browser chevron; the accessible name is unchanged
  const tokenSel = bar.getByLabel("Token", { exact: true });
  const pill = await tokenSel.evaluate((el) => { const chip = el.parentElement!, label = chip.querySelector("label")!;
    return { colon: getComputedStyle(label, "::after").content, arrow: getComputedStyle(chip, "::after").content, appearance: getComputedStyle(el).appearance }; });
  expect(pill.colon, "the label ends with a colon").toContain(":");
  expect(pill.arrow, "the pill ends with a small ▾").toContain("\u25BE");
  expect(pill.appearance, "no browser chevron").toBe("none");
  const tokenChip = tokenSel.locator("xpath=..");
  const idle = await tokenChip.evaluate((el) => getComputedStyle(el).backgroundColor);
  const bg = await apply.evaluate((el) => getComputedStyle(el).backgroundColor);
  const accent = await page.evaluate(() => { const d = document.createElement("div"); d.style.background = "var(--cl-accent)"; document.body.append(d); const c = getComputedStyle(d).backgroundColor; d.remove(); return c; });
  expect(bg, "Apply filters is not a solid accent button").not.toBe(accent);
  for (const theme of ["dark", "light"]) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    await expectNoAxeViolations(page, `demo transactions filters, ${theme}`);
    await expectNoOverflow(page, `demo transactions filters, ${theme}`);
    if (dir) await page.screenshot({ path: `${dir}/${size}-demo-tx-filters-${theme}.jpg`, type: "jpeg", quality: 80, fullPage: size !== 1440 });
  }
  // B412: a pill set to something other than "Any" is tinted (mockup 02's active Chain pill), before and after Apply
  await tokenSel.selectOption("USDC");
  expect(await tokenChip.evaluate((el) => getComputedStyle(el).backgroundColor), "a set pill is tinted").not.toBe(idle);
  await tokenSel.selectOption("");
  // still a real submit: a chosen chain applies and shows as a chip
  await bar.getByLabel("Chain").selectOption({ index: 1 });
  await apply.click();
  await expect(page.getByTestId("tx-filter-chips")).toBeVisible();
  // the button says how many filters are on; the search box is not one of them, it is never folded
  if (size === 390) await expect(toggle).toHaveText("Filters · 1 on");
});
