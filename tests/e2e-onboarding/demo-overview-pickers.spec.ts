import { expect, test } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow } from "../e2e-merchant/helpers";
import { ensureSampleCompany } from "./sample-company";
import { serverErrorsSince, serverErrorMark } from "./server-errors";

/*
 * B345 (mockup 01-overview-dark: "1 Nov – 30 Nov 2026 ▾", "All entities ▾" and "Reconciliation report" on the title
 * row): in the demo workspace at 1440 px the Overview's month and entity are pills of one height on the title row, beside
 * "Reconciliation report", and the key figures start right under the title (before B345: a full-width form card with a
 * solid blue "Show" button sat between the title and the figures). Still a plain GET form: a chosen month applies.
 * Both themes and the phone: axe clean, no sideways scroll. DEMO_SCREENSHOT_DIR=<dir> saves screenshots.
 */
const dir = process.env.DEMO_SCREENSHOT_DIR;
test.beforeAll(ensureSampleCompany);
let mark = 0;
test.beforeEach(async () => { mark = await serverErrorMark(); });
test.afterEach(async () => { expect(await serverErrorsSince(mark), "the server threw no error while the demo was read").toEqual([]); });

test("demo Overview: month and entity are pills on the title row, as mockup 01", async ({ page }, info) => {
  test.setTimeout(240_000);
  const size = info.project.name === "mobile" ? 390 : 1440;
  await page.goto("/control/sign-in");
  await page.getByTestId("demo-card").getByRole("link", { name: "Open demo" }).click();
  await expect(page).toHaveURL(/\/control\/merchant(\/overview)?$/);
  const pills = page.getByTestId("entity-month-pills");
  await expect(pills).toBeVisible({ timeout: 60_000 });
  await page.waitForLoadState("load");
  const show = pills.getByRole("button", { name: "Show" });
  const month = (await pills.getByLabel("Month").locator("xpath=..").boundingBox())!;
  const entity = (await pills.getByLabel("Entity").locator("xpath=..").boundingBox())!;
  const report = (await page.getByTestId("overview-report").boundingBox())!;
  const button = (await show.boundingBox())!;
  for (const [name, b] of [["Entity", entity], ["Show", button], ["Reconciliation report", report]] as const)
    expect(Math.abs(b.height - month.height), `${name} is as tall as the Month pill`).toBeLessThanOrEqual(1);
  if (size === 1440) {
    const h1 = (await page.getByRole("heading", { level: 1 }).boundingBox())!;
    for (const [name, b] of [["Month", month], ["Entity", entity], ["Show", button], ["Reconciliation report", report]] as const)
      expect(Math.abs((b.y + b.height / 2) - (h1.y + h1.height / 2)), `${name} on the title row`).toBeLessThanOrEqual(4);
    const kpis = (await page.getByTestId("overview-kpis").boundingBox())!;
    expect(kpis.y - (h1.y + h1.height), "the key figures start under the title, no form card between").toBeLessThanOrEqual(60);
  }
  const bg = await show.evaluate((el) => getComputedStyle(el).backgroundColor);
  const accent = await page.evaluate(() => { const d = document.createElement("div"); d.style.background = "var(--cl-accent)"; document.body.append(d); const c = getComputedStyle(d).backgroundColor; d.remove(); return c; });
  expect(bg, "Show is not a solid accent button").not.toBe(accent);
  for (const theme of ["dark", "light"]) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await expectNoAxeViolations(page, `demo overview pickers, ${theme}`);
    await expectNoOverflow(page, `demo overview pickers, ${theme}`);
    if (dir) await page.screenshot({ path: `${dir}/${size}-demo-overview-pickers-${theme}.png` });
  }
  // still a plain GET form: another month applies
  // B351: each month reads as mockup 01's date range ("1 Nov – 30 Nov 2026"); the value sent stays YYYY-MM
  const options = await pills.getByLabel("Month").locator("option").evaluateAll((els) => els.map((o) => ({ value: (o as HTMLOptionElement).value, text: o.textContent ?? "" })));
  for (const o of options) expect(o.text, `month ${o.value} reads as a date range`).toMatch(/^1 [A-Z][a-z]{2} – \d{2} [A-Z][a-z]{2} \d{4}$/);
  if (options.length > 1) {
    const other = options.at(-2)!.value;
    await pills.getByLabel("Month").selectOption({ value: other });
    await show.click();
    await expect(page).toHaveURL(new RegExp(`month=${other}`));
    await expect(page.getByTestId("overview-kpis")).toHaveAttribute("aria-label", `Key figures for ${other}`);
  }
});
