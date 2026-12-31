import { expect, test } from "@playwright/test";
import { download, expectNoAxeViolations, expectNoOverflow, nav, signIn } from "./helpers";
import { reconciledDemo } from "./setup";
import { showFilters } from "../phone-filters";

/*
 * v4 M3b: the Invoices screen (in the style of mockup 02-transactions-dark): tabs, filters, status, what is still open,
 * the way to the payment or the exception, and the CSV. Fictional data only.
 * MERCHANT_SCREENSHOT_DIR=<dir> saves the PR screenshots.
 */
const dir = process.env.MERCHANT_SCREENSHOT_DIR;

test("Invoices: status tabs, filters, links and CSV", async ({ page }, info) => {
  test.setTimeout(180_000);
  const phone = info.project.name === "mobile", where = (x: string) => `${x} (${info.project.name})`;
  await reconciledDemo(page, info);
  await signIn(page, "finance@straits-demo.example", info);
  await nav(page, "Invoices");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Invoices");
  await expect(page.getByTestId("invoices-open-total")).toContainText("Still open:");
  const short = page.getByTestId("invoice-row").filter({ hasText: "BK-24823" });
  await expect(short.getByTestId("invoice-status")).toHaveText("Exception");
  await expectNoAxeViolations(page, where("invoices"));
  await expectNoOverflow(page, where("invoices"));
  if (dir) {
    for (const theme of ["dark", "light"] as const) {
      await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
      await expectNoAxeViolations(page, where(`invoices, ${theme}`));
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: `${dir}/${phone ? 390 : 1440}-invoices-${theme}.jpg`, type: "jpeg", quality: 80, fullPage: true });
    }
  }

  await test.step("a tab shows only its invoices, and the filters keep the tab", async () => {
    await page.getByTestId("invoice-tab-paid").click();
    await expect(page.getByTestId("invoice-tab-paid")).toHaveAttribute("aria-current", "page");
    for (const t of await page.getByTestId("invoice-status").allTextContents()) expect(t).toMatch(/^(Paid|Paid with difference|Overpaid)$/);
    await showFilters(page);
    await page.getByLabel("Entity", { exact: true }).selectOption("ENT-SG-02");
    await page.getByRole("button", { name: "Apply filters" }).click();
    await expect(page).toHaveURL(/entity=ENT-SG-02/);
    await expect(page).toHaveURL(/status=paid/);
  });

  await test.step("the columns a person hides stay hidden after a reload (B185)", async () => {
    await page.goto("/control/merchant/invoices");
    const age = page.getByRole("columnheader", { name: /^Age/ });
    await expect(age).toBeVisible();
    await page.getByRole("button", { name: "Columns" }).click();
    await page.getByRole("checkbox", { name: "Age" }).uncheck();
    await page.keyboard.press("Escape");
    await expect(age).toHaveCount(0);
    await page.reload();
    await page.getByTestId("invoice-row").first().waitFor();
    await expect(age).toHaveCount(0);
    await page.getByRole("button", { name: "Columns" }).click();
    await page.getByRole("checkbox", { name: "Age" }).check();
    await page.keyboard.press("Escape");
    await page.reload();
    await page.getByTestId("invoice-row").first().waitFor();
    await expect(age).toBeVisible();
  });

  await test.step("the CSV holds the tab's rows", async () => {
    await page.goto("/control/merchant/invoices?status=exception");
    const rows = await page.getByTestId("invoice-row").count();
    const file = await download(page, () => page.getByTestId("export-invoices-csv").click());
    expect(file.bytes.toString("utf8").trimEnd().split("\r\n")).toHaveLength(rows + 1);
  });

  await test.step("an exception opens from its invoice", async () => {
    await page.getByRole("link", { name: "Open exception BK-24823" }).click();
    await expect(page).toHaveURL(/\/exceptions\/EX-BK-24823/);
  });
});
