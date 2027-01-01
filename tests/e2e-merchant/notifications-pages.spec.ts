import { expect, test } from "@playwright/test";
import { Pool } from "pg";
import { MERCHANT_E2E } from "./env";
import { expectNoAxeViolations, expectNoOverflow, signIn } from "./helpers";

/* B368: Notifications used to stop at the newest 100 without saying so, and "Mark all as read" marked only those. Now
   50 a page with "Showing 1–50 of N", Newer / Older links, and the button says it marks this page's ones while others
   are still unread. Fictional notifications only (inserted with the schema owner, as the database raises them). */

const EMAIL = "admin@straits-demo.example";

test.beforeAll(async () => {
  const pool = new Pool({ connectionString: MERCHANT_E2E.ownerUrl });
  try {
    const { rows } = await pool.query<{ org_id: string; role: string }>(
      "select m.org_id, m.role from organization_memberships m join users u on u.id = m.user_id where u.email = $1 and m.revoked_at is null limit 1", [EMAIL]);
    const { org_id: org, role } = rows[0];
    for (let i = 0; i < 70; i++) {
      await pool.query(
        "insert into notifications (org_id, kind, audience_role, subject_type, subject_id, title, dedupe_key, created_at) values ($1, 'run_failed', $2, 'run', $3, $4, $5, $6) on conflict do nothing",
        [org, role, `b368-${i}`, `Fictional run B368-${i} failed`, `b368-e2e-${i}`, new Date(Date.UTC(2026, 0, 1, 0, i))]);
    }
  } finally { await pool.end(); }
});

test("Notifications: 50 a page, the count, Older and Newer, and the button names what it marks", async ({ page }, info) => {
  test.setTimeout(180_000);
  await signIn(page, EMAIL, info);
  await page.goto("/control/merchant/notifications");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Notifications");
  await expect(page.getByTestId("notification")).toHaveCount(50);
  await expect(page.getByTestId("notifications-range")).toHaveText(/^Showing 1–50 of \d+, newest first\.$/);
  // more than 50 are unread, so the button marks only this page's and says so
  await expect(page.getByRole("button", { name: /^Mark these \d+ as read$/ })).toBeVisible();
  const pager = page.getByTestId("notifications-pager");
  await expect(pager).toContainText("Page 1 of");
  await expect(pager.getByRole("link", { name: "Newer" })).toHaveCount(0);
  for (const width of info.project.name === "mobile" ? [390] : [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expectNoAxeViolations(page, `notifications page 1 at ${width}px`);
    await expectNoOverflow(page, `notifications page 1 at ${width}px`);
  }
  const firstTitle = await page.getByTestId("notification").first().textContent();
  await pager.getByRole("link", { name: "Older" }).click();
  await expect(page).toHaveURL(/\/control\/merchant\/notifications\?page=2$/);
  await expect(page.getByTestId("notifications-range")).toHaveText(/^Showing 51–\d+ of \d+, newest first\.$/);
  expect(await page.getByTestId("notification").first().textContent()).not.toBe(firstTitle);
  await expect(page.getByTestId("notifications-pager").getByRole("link", { name: "Newer" })).toBeVisible();
  // a page past the end shows the last page, not an empty list
  await page.goto("/control/merchant/notifications?page=999");
  await expect(page.getByTestId("notification").first()).toBeVisible();
  await expect(page.getByTestId("notifications-pager").getByRole("link", { name: "Older" })).toHaveCount(0);
});
