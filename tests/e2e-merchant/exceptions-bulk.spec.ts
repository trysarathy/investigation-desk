import { expect, test } from "@playwright/test";
import { ownerQuery, resetMerchantDatabase } from "./db";
import { api, expectNoAxeViolations, expectNoOverflow, settled, signIn } from "./helpers";

/*
 * v4 M3b (mockup 05-exceptions-dark): one comment on several exceptions, and pages of 50. Fictional data only.
 * MERCHANT_SCREENSHOT_DIR=<dir> saves the PR screenshots.
 */
const dir = process.env.MERCHANT_SCREENSHOT_DIR;

test("Exceptions: comment on several at once; pages of 50", async ({ page }, info) => {
  test.setTimeout(150_000);
  const width = info.project.name === "mobile" ? 390 : 1440, where = (x: string) => `${x} (${info.project.name})`;
  await resetMerchantDatabase();
  await signIn(page, "ops@straits-demo.example", info);
  expect((await api(page, "POST", "/api/control/merchant/reconcile", { entityId: "ENT-SG-01" })).status()).toBe(200);
  await page.goto("/control/merchant/exceptions");
  await settled(page);
  await expect(page.getByTestId("table-pager")).toHaveCount(0); // one page needs no pager
  const rows = page.getByTestId("exception-row");
  const ids = await rows.locator("[data-exception-id]").evaluateAll((els) => els.slice(0, 2).map((e) => (e as HTMLElement).dataset.exceptionId!));
  expect(ids).toHaveLength(2);

  await test.step("a comment lands on each selected exception, which moves to Investigating", async () => {
    for (const id of ids) await page.getByLabel(`Select ${id}`, { exact: true }).check();
    await page.getByRole("button", { name: "Add comment" }).click();
    const form = page.getByTestId("bulk-comment");
    await form.getByLabel("Comment on 2 exceptions").fill("Asked the customer for the balance (fictional).");
    if (dir) for (const theme of ["dark", "light"] as const) {
      await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)))); // colour transitions done, so axe reads the final colours
      await expectNoAxeViolations(page, where(`bulk comment, ${theme}`));
      await page.screenshot({ path: `${dir}/${width}-bulk-comment-${theme}.jpg`, type: "jpeg", quality: 80 });
    }
    await expectNoOverflow(page, where("bulk comment"));
    await form.getByRole("button", { name: "Comment on 2" }).click();
    await expect(page.getByRole("status").filter({ hasText: "your comment is on 2 exceptions" })).toBeVisible({ timeout: 30_000 });
    const stored = await ownerQuery<{ exception_id: string }>("select exception_id from recon_exception_notes where body like 'Asked the customer for the balance%' order by 1");
    expect(stored.map((x) => x.exception_id)).toEqual([...ids].sort());
    await page.goto("/control/merchant/exceptions?status=investigating");
    for (const id of ids) await expect(rows.filter({ has: page.locator(`[data-exception-id="${id}"]`) })).toHaveCount(1);
  });

  await test.step("more than 50 rows are paged; search still covers every page", async () => {
    await ownerQuery(`insert into recon_exceptions select r.* from recon_exceptions e cross join generate_series(1, 60) g
      cross join lateral jsonb_populate_record(e, jsonb_build_object('id', 'EX-PAGE-' || lpad(g::text, 3, '0'), 'order_id', null)) r where e.id = $1`, [ids[0]]);
    await page.goto("/control/merchant/exceptions");
    await settled(page);
    const pager = page.getByTestId("table-pager");
    await expect(rows).toHaveCount(50);
    await expect(pager).toContainText("Page 1 of 2");
    await expect(pager.getByRole("button", { name: "Previous" })).toBeDisabled();
    await expectNoAxeViolations(page, where("exceptions, page 1"));
    await expectNoOverflow(page, where("exceptions, page 1"));
    if (dir) { await pager.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${dir}/${width}-pages-dark.jpg`, type: "jpeg", quality: 80 }); }
    await pager.getByRole("button", { name: "Next" }).click();
    await expect(pager).toContainText("Page 2 of 2");
    await expect(pager.getByRole("button", { name: "Next" })).toBeDisabled();
    await page.getByRole("searchbox", { name: "Search exceptions" }).fill("EX-PAGE-001");
    await expect(rows).toHaveCount(1);
  });
});
