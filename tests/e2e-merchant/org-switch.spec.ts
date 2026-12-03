import { createHash, randomBytes } from "node:crypto";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { ownerQuery } from "./db";
import { MERCHANT_E2E } from "./env";
import { LIVE, SAMPLE, sampleCompany, twoOrgPerson } from "./org-switch-setup";
import { expectNoAxeViolations, expectNoOverflow, signIn, signOut } from "./helpers";

/*
 * v1/email-access part C: a person in several organisations sees an organisation switcher in the header and switches;
 * a person accepting a multi-organisation invitation (a sample company and a live organisation) lands in the sample
 * company, sees the note "You're viewing sample data. Switch to <live> for the live workspace." and its switch button;
 * a person in one organisation sees no switcher. The sample company is made here directly in the test database (data
 * mode 'sample_company', drizzle/0095), independent of the sample-company builder. Fictional data only.
 */

const LIVE_NAME = LIVE.merchant.name;

const who = (info: TestInfo, name: string) => `${name}-${info.project.name}@org-switch.example`;

async function checkPage(page: Page, info: TestInfo, where: string) {
  await expectNoAxeViolations(page, `${where} (${info.project.name})`);
  await expectNoOverflow(page, `${where} (${info.project.name})`);
}

test("a person in two organisations sees the switcher and switches", async ({ page }, info) => {
  const email = who(info, "two");
  await twoOrgPerson(email);
  // no organisation selected yet: a person in a sample company and a live one lands in the sample company
  await signIn(page, email, info);
  await expect(page.getByTestId("org-name")).toContainText(SAMPLE.name);
  const switcher = page.getByRole("banner").getByTestId("org-switcher");
  await expect(switcher).toBeVisible();
  const select = switcher.getByLabel("Organisation");
  await expect(select.locator("option")).toHaveText([`${LIVE_NAME}`, `${SAMPLE.name} · Sample (current)`]);
  await expect(page.getByRole("complementary", { name: "Data notice" })).toContainText("Sample · fictional data");
  await checkPage(page, info, "sample company with the switcher");
  await select.selectOption(LIVE.merchant.slug);
  await switcher.getByRole("button", { name: "Switch" }).click();
  await expect(page).toHaveURL(/\/control\/merchant$/);
  await expect(page.getByTestId("org-name")).toContainText(LIVE_NAME);
  await expect(page.getByRole("banner").getByTestId("org-switcher-select").locator("option:checked")).toHaveText(`${LIVE_NAME} (current)`);
  await expect(page.getByTestId("sample-note")).toHaveCount(0);
  await checkPage(page, info, "live organisation with the switcher");
  await signOut(page);
});

test("a person accepting an invitation to a sample company and a live organisation lands in the sample company with the note", async ({ page }, info) => {
  const sampleId = await sampleCompany();
  const [live] = await ownerQuery<{ id: string }>(`select id from organizations where slug = $1`, [LIVE.merchant.slug]);
  const [creator] = await ownerQuery<{ id: string }>(`select id from users order by created_at limit 1`);
  const email = who(info, "invited");
  // one invitation for both organisations, as the platform console makes it (drizzle/0097), written here as the owner
  const token = randomBytes(32).toString("base64url");
  const sha = createHash("sha256").update(token, "utf8").digest("hex");
  const derived = (orgId: string) => createHash("sha256").update(`batch:${sha}:${orgId}`, "utf8").digest("hex");
  const [b] = await ownerQuery<{ id: string }>(`insert into org_invitation_batches (token_sha256, created_by_user_id, expires_at) values ($1, $2, now() + interval '1 day') returning id`, [sha, creator.id]);
  for (const orgId of [sampleId, live.id]) {
    await ownerQuery(`insert into org_invitations (org_id, email, role, token_sha256, invited_by, invited_via, expires_at, batch_id)
      values ($1, $2, 'viewer', $3, $4, 'platform', now() + interval '1 day', $5)`, [orgId, email, derived(orgId), creator.id, b.id]);
  }
  await page.goto(`/control/invite#token=${token}`);
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Your name").fill("Invited Person (fictional)");
  await page.getByLabel("Choose a password").fill(MERCHANT_E2E.password);
  await page.getByLabel("Repeat the password").fill(MERCHANT_E2E.password);
  await page.getByRole("button", { name: "Accept invitation" }).click();
  await expect(page.getByTestId("invite-accepted")).toBeVisible();
  await expect(page.getByTestId("invite-joined")).toContainText(`${SAMPLE.name} (sample company, fictional data): Viewer`);
  await expect(page.getByTestId("invite-joined")).toContainText(`${LIVE_NAME}: Viewer`);
  await signIn(page, email, info);
  await expect(page.getByTestId("org-name")).toContainText(SAMPLE.name);
  const note = page.getByRole("note").filter({ hasText: "You're viewing sample data." });
  await expect(note).toHaveText(new RegExp(`You're viewing sample data\\. Switch to ${LIVE_NAME.replace(/[()]/g, "\\$&")} for the live workspace\\.`));
  await checkPage(page, info, "sample company landing note");
  await note.getByRole("button", { name: `Switch to ${LIVE_NAME}` }).click();
  await expect(page.getByTestId("org-name")).toContainText(LIVE_NAME);
  await expect(page.getByTestId("sample-note")).toHaveCount(0);
  await signOut(page);
});

test("a person in one organisation sees no switcher", async ({ page }, info) => {
  await signIn(page, "viewer@kestrelbay-live.example", info);
  await expect(page.getByTestId("org-name")).toContainText(LIVE_NAME);
  await expect(page.getByTestId("org-switcher")).toHaveCount(0);
  await expect(page.getByTestId("sample-note")).toHaveCount(0);
  await signOut(page);
});
