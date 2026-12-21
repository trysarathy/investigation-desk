import { spawnSync } from "node:child_process";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { Pool } from "pg";
import { expectNoAxeViolations, expectNoOverflow } from "../e2e-merchant/helpers";
import { ONBOARDING_E2E } from "./env";
import { readOutbox } from "../support/email-outbox";
import { base32decode, totp } from "../support/totp";

/*
 * v1/email-access Part A in the browser, on desktop and on a phone: "Email me a sign-in code" with the local outbox
 * standing in for Resend (CLEARLINE_EMAIL_SENDER=outbox; the code is read from the outbox table as the owner, as an
 * inbox would). An invited Viewer signs in with a code (no password, the invitation accepted at sign-in); an unknown
 * address gets the same neutral answer and no e-mail; a wrong code gets one generic refusal; an invited Admin signed in
 * by code must set up an authenticator app first, without being asked for a password. axe-core: 0 violations.
 * Fictional organisations and people only.
 */
const MERCHANT = "e2e-pwless-merchant";

async function owner<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const pool = new Pool({ connectionString: ONBOARDING_E2E.ownerUrl, max: 1 });
  try { return (await pool.query(text, params)).rows as T[]; } finally { await pool.end(); }
}
async function invite(email: string, role: string) {
  await owner(`insert into org_invitations (org_id, email, role, token_sha256, invited_via, expires_at)
    select id, $1, $2, encode(sha256(convert_to($1 || '-' || clock_timestamp()::text, 'UTF8')), 'hex'), 'cli', now() + interval '3 days' from organizations where slug = $3`, [email, role, MERCHANT]);
}
async function codeFor(email: string): Promise<string | null> {
  const m = (await readOutbox(ONBOARDING_E2E.ownerUrl, email)).filter((x) => x.kind === "sign_in_code").at(-1);
  return m ? (/code is ([0-9]{6})\./.exec(m.text)?.[1] ?? null) : null;
}
let n = 0;
async function fresh(page: Page, info: TestInfo) {
  n += 1;
  await page.context().clearCookies();
  await page.context().setExtraHTTPHeaders({ "x-forwarded-for": `198.18.${info.project.name === "mobile" ? 11 : 10}.${n}` });
  await page.goto("/control/sign-in");
}
async function askForCode(page: Page, email: string) {
  await page.getByRole("button", { name: "Email me a sign-in code" }).click();
  await page.getByLabel("E-mail address").fill(email);
  await page.getByRole("button", { name: "Send me a code" }).click();
  await expect(page.getByTestId("email-code-sent")).toHaveText("If this address is invited to Clearline, a code is on its way. It works once, for 10 minutes.");
}

test.beforeAll(() => {
  const env = { ...process.env, DATABASE_URL: ONBOARDING_E2E.ownerUrl, DATABASE_OWNER_URL: ONBOARDING_E2E.ownerUrl, CLEARLINE_ORIGIN: ONBOARDING_E2E.origin };
  const exists = spawnSync("psql", [ONBOARDING_E2E.ownerUrl, "-Atc", `select 1 from organizations where slug = '${MERCHANT}'`], { encoding: "utf8" });
  if (exists.stdout.trim() === "1") return;
  const r = spawnSync("npx", ["tsx", "--conditions=react-server", "scripts/control/admin.ts", "create-merchant", MERCHANT, "--name", "Wool World Pty Ltd (fictional)", "--timezone", "Australia/Sydney"], { env, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`create-merchant failed: ${r.stderr || r.stdout}`);
});

test("Email me a sign-in code: invited people sign in without a password; unknown addresses learn nothing; MFA still first for an Admin", async ({ page }, info) => {
  const p = info.project.name;
  const viewer = `viewer-pwless-${p}@woolworld.example`, admin = `admin-pwless-${p}@woolworld.example`, stranger = `stranger-${p}@coatsrus.example`;
  await invite(viewer, "viewer");
  await invite(admin, "admin");

  await test.step("the sign-in page offers the code above the unchanged password form", async () => {
    await fresh(page, info);
    await expect(page.getByRole("button", { name: "Email me a sign-in code" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Sign in with Google" })).toHaveCount(0); // Google is not configured here
    await expect(page.getByLabel("Work email", { exact: true })).toBeVisible();
    await expect(page.getByLabel("Password")).toBeVisible();
    await expectNoAxeViolations(page, "sign-in with the code option");
    await expectNoOverflow(page, "sign-in with the code option");
  });

  await test.step("an unknown address gets the same answer and no e-mail", async () => {
    await askForCode(page, stranger);
    await expectNoAxeViolations(page, "code requested");
    await expectNoOverflow(page, "code requested");
    expect(await codeFor(stranger)).toBeNull();
  });

  await test.step("a wrong code is refused with one generic message", async () => {
    await fresh(page, info);
    await askForCode(page, viewer);
    const code = await codeFor(viewer);
    expect(code).toMatch(/^[0-9]{6}$/);
    await page.getByLabel("6-digit sign-in code").fill(code === "000000" ? "111111" : "000000");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "That code did not work." })).toBeVisible();
    await expectNoAxeViolations(page, "wrong code");
    // the right code then signs the invited Viewer in: no password, the invitation accepted at sign-in
    await page.getByLabel("6-digit sign-in code").fill(code!);
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page).not.toHaveURL(/\/control\/sign-in/);
    await expect(page.getByTestId("signed-in-as").first()).toContainText(viewer);
    const st = await owner<{ status: string }>("select status from org_invitations where email = $1", [viewer]);
    expect(st).toEqual([{ status: "accepted" }]);
  });

  await test.step("an invited Admin signed in by code must set up MFA first, and is not asked for a password", async () => {
    await fresh(page, info);
    await askForCode(page, admin);
    await page.getByLabel("6-digit sign-in code").fill((await codeFor(admin))!);
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page).toHaveURL(/\/control\/security\?required=enrol$/);
    await expect(page.getByTestId("mfa-required")).toBeVisible();
    await expect(page.getByTestId("enrol-no-password")).toBeVisible();
    await expect(page.getByLabel("Your password")).toHaveCount(0);
    await expectNoAxeViolations(page, "security page, passwordless enrolment");
    await page.getByRole("button", { name: "Set up an authenticator app" }).click();
    const secret = base32decode((await page.getByTestId("totp-secret").textContent())!.trim());
    await page.getByLabel("6-digit code from the app").fill(totp(secret));
    await page.getByRole("button", { name: "Turn on" }).click();
    await expect(page.getByTestId("recovery-codes")).toBeVisible();
    await page.getByRole("button", { name: "I have saved them" }).click();
    await expect(page.getByTestId("mfa-status")).toContainText("On: authenticator app");
    await page.getByRole("link", { name: "Continue to Clearline Control" }).click();
    await expect(page).not.toHaveURL(/\/control\/(sign-in|security)/);
    await expect(page.getByTestId("signed-in-as").first()).toContainText(admin);
  });
});
