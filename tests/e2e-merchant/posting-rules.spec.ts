import { expect, test } from "@playwright/test";
import { api, download, expectNoAxeViolations, expectNoOverflow, settled, signIn } from "./helpers";

/* v4 B157: Posting rules sign-off "Export CSV". Finance downloads the version on screen with every worked example
   (fictional figures); Payment Operations sees no button and is refused. axe in both themes, no horizontal scroll, at the
   project's width (desktop 1280, phone 390). One sign-in per test (the suite shares the auth rate limit). */
const dir = process.env.MERCHANT_SCREENSHOT_DIR;

test("posting rules: Finance exports the version on screen", async ({ page }, info) => {
  test.setTimeout(180_000);
  const phone = info.project.name === "mobile";
  await signIn(page, "finance@straits-demo.example", info);
  await page.goto("/control/merchant/posting-rules");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Posting rules sign-off");
  const sha = (await page.getByTestId("rules-sha256").textContent())!.trim();
  const d = await download(page, () => page.getByTestId("export-posting-rules-csv").click());
  expect(d.name).toMatch(/^clearline-posting-rules-PR-[0-9a-f]{12}\.csv$/);
  const lines = d.bytes.toString("utf8").trimEnd().split("\r\n");
  expect(lines[0]).toBe("version,catalogue_sha256,section,pattern,title,status,when,debit_rule,credit_rule,example,currency,entry_date,computed_by,account,account_name,debit,credit,on_approval,note");
  expect(lines.length).toBeGreaterThan(await page.getByTestId("rule-pattern").count());
  for (const l of lines.slice(1)) expect(l.split(",")[1]).toBe(sha);
  await settled(page);
  await expectNoOverflow(page, `posting rules (${info.project.name})`);
  for (const theme of ["dark", "light"] as const) {
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await expectNoAxeViolations(page, `posting rules, ${theme} (${info.project.name})`);
    if (dir) await page.screenshot({ path: `${dir}/${phone ? 390 : 1440}-posting-rules-${theme}.jpg`, type: "jpeg", quality: 80 });
  }
});

test("posting rules: Payment Operations sees no export and is refused", async ({ page }, info) => {
  await signIn(page, "ops@straits-demo.example", info);
  await page.goto("/control/merchant/posting-rules");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Posting rules sign-off");
  await expect(page.getByTestId("export-posting-rules-csv")).toHaveCount(0);
  expect((await api(page, "GET", "/api/control/merchant/exports/posting-rules")).status()).toBe(403);
});
