import { spawnSync } from "node:child_process";
import { expect, test } from "@playwright/test";
import { api, expectNoAxeViolations, expectNoOverflow, shot, signIn } from "./helpers";
import { MERCHANT_E2E } from "./env";

/* Step 9 (WOW 5, B40): an Admin ends an Auditor's access from the Evidence page. A fresh fictional Auditor per project
   (desktop, mobile) with a November grant; the Admin sees it Active with "End access now", confirms, and the row reads
   Revoked with no button, also after a reload. Axe 0 and no horizontal scroll at the project's width. */
test("an Admin ends an Auditor's access from the Evidence page", async ({ page }, info) => {
  test.setTimeout(180_000);
  const email = `auditor.e2e.${info.project.name}@audit-firm.example`;
  const r = spawnSync("npx", ["tsx", "--conditions=react-server", "tests/e2e-merchant/auditor-grant-cli.ts", email], {
    env: { ...process.env, DATABASE_URL: MERCHANT_E2E.ownerUrl, CLEARLINE_SEED_PASSWORD: MERCHANT_E2E.password }, encoding: "utf8" });
  expect(r.status, r.stderr).toBe(0);

  await signIn(page, "admin@straits-demo.example", info);
  await page.goto("/control/merchant/evidence");
  const row = page.getByTestId("auditor-access").getByRole("listitem").filter({ hasText: email });
  await expect(row).toHaveAttribute("data-state", "active");
  await expect(row).toContainText("2026-11");
  await expectNoAxeViolations(page, "evidence with an active auditor");
  await expectNoOverflow(page, "evidence with an active auditor");
  // B255: "Export CSV" beside the heading; the file lists this grant, active, with its month
  const link = page.getByTestId("export-auditor-access-csv");
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute("href", "/api/control/merchant/exports/auditor-access");
  await shot(page, info, "evidence-auditor-access", { locator: "[data-testid=auditor-access]" });
  const res = await api(page, "GET", "/api/control/merchant/exports/auditor-access");
  expect(res.status()).toBe(200);
  const line = (await res.text()).split("\r\n").find((l) => l.includes(email))!;
  expect(line.split(",").slice(2, 5)).toEqual(["2026-11", "2026-11", "Active"]);
  // B261: the daily roots file answers the Admin with its header (and one row per root the page lists); the button shows only when there is a root
  const roots = await api(page, "GET", "/api/control/merchant/exports/daily-roots");
  expect(roots.status()).toBe(200);
  expect((await roots.text()).split("\r\n")[0]).toBe("day,records,root,signed,key_id,sig_alg,signature_hex,sealed,computed_at,tree_alg,leaf_alg,statement");
  const origin = new URL(page.url()).origin;
  await page.context().addCookies([{ name: "clearline_theme", value: "light", url: origin }]);
  await page.reload();
  await expectNoAxeViolations(page, "evidence with an active auditor, light");
  await expectNoOverflow(page, "evidence with an active auditor, light");
  await shot(page, info, "evidence-auditor-access-light", { locator: "[data-testid=auditor-access]" });
  await page.context().clearCookies({ name: "clearline_theme" });
  await page.reload();

  page.once("dialog", (d) => void d.accept());
  await row.getByRole("button", { name: "End access now" }).click();
  // the page refreshes itself: the row turns Revoked and its button goes
  await expect(row).toHaveAttribute("data-state", "revoked");

  await page.reload();
  const after = page.getByTestId("auditor-access").getByRole("listitem").filter({ hasText: email });
  await expect(after).toHaveAttribute("data-state", "revoked");
  await expect(after.getByRole("button", { name: "End access now" })).toHaveCount(0);
});
