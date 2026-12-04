import { spawnSync } from "node:child_process";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { Pool } from "pg";
import { expectNoAxeViolations, expectNoOverflow } from "../e2e-merchant/helpers";
import { ONBOARDING_E2E } from "./env";
import { readOutbox } from "../support/email-outbox";
import { POLICY_VERSION, TERMS_ACCEPTANCE_TEXT } from "../../src/lib/clearline/legal";

/*
 * v1/self-serve part A in the browser, on desktop and on a phone (CLEARLINE_SELF_SIGNUP=1 in this suite's server; the
 * local outbox stands in for Resend and the code is read from it as the owner, as an inbox would). A visitor follows
 * "Create your account" from the sign-in page, fills in the form, ticks the Terms, gets a code by e-mail and lands on
 * Get started of their own new organisation, with the organisation switcher (they are also a Viewer of the sample
 * company), the 24-hour two-factor banner and Setup's first entity filled in from the sign-up. Signing in again later
 * lands there too, never in the sample company first. An address that already has an account gets the same answer and
 * no code. axe-core: 0 violations on every screen. Fictional companies and people only.
 */
const SAMPLE = "e2e-sample-company";

async function owner<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const pool = new Pool({ connectionString: ONBOARDING_E2E.ownerUrl, max: 1 });
  try { return (await pool.query(text, params)).rows as T[]; } finally { await pool.end(); }
}
const mails = async (to: string, kind: string) => (await readOutbox(ONBOARDING_E2E.ownerUrl, to)).filter((x) => x.kind === kind);
async function codeFor(email: string): Promise<string | null> {
  const m = (await mails(email, "sign_up_code")).at(-1);
  return m ? (/code is ([0-9]{6})\./.exec(m.text)?.[1] ?? null) : null;
}
let n = 0;
async function fresh(page: Page, info: TestInfo, path = "/control/sign-in") {
  n += 1;
  await page.context().clearCookies();
  await page.context().setExtraHTTPHeaders({ "x-forwarded-for": `198.18.${info.project.name === "mobile" ? 21 : 20}.${n}` });
  await page.goto(path);
}
async function fillForm(page: Page, o: { name: string; company: string; email: string; country: string; currency: string }) {
  await page.getByLabel("Your name").fill(o.name);
  await page.getByLabel("Company").fill(o.company);
  await page.getByLabel("Country").selectOption({ label: o.country });
  await page.getByLabel("Base currency").selectOption(o.currency);
  await page.getByLabel("Work e-mail address").fill(o.email);
  await page.getByTestId("sign-up-terms").check();
}

// A current sample company (fictional data) for new organisations' Viewer membership: the sample seed through the
// real admin CLI, then marked as the platform's sample company (as the platform console's sample builder would).
test.beforeAll(async () => {
  if ((await owner(`select 1 from organizations where slug = $1`, [SAMPLE])).length) return;
  const env = { ...process.env, DATABASE_URL: ONBOARDING_E2E.ownerUrl, DATABASE_OWNER_URL: ONBOARDING_E2E.ownerUrl, CLEARLINE_ORIGIN: ONBOARDING_E2E.origin };
  const r = spawnSync("npx", ["tsx", "--conditions=react-server", "scripts/control/admin.ts", "create-org", SAMPLE, "Sample company (fictional)", "sample"], { env, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`create-org failed: ${r.stderr || r.stdout}`);
  await owner(`update organizations set data_mode = 'sample_company', fictional = true where slug = $1`, [SAMPLE]);
  await owner(`insert into sample_companies (org_id, code, created_by, units_done, units_total, finished_at)
    select o.id, 'e2esmpl1', u.id, 1, 1, now() from organizations o, users u where o.slug = $1 and u.email = 'operator@platform.example'`, [SAMPLE]);
});

test("Create your account: a visitor signs up with an e-mailed code and lands on Get started of their own organisation", async ({ page }, info) => {
  const p = info.project.name;
  const email = `owner-${p}@coatsrus-signup.example`;
  const company = `Coats R Us ${p} (fictional)`;

  await test.step("the sign-in page offers Create your account as a secondary link", async () => {
    await fresh(page, info);
    const link = page.getByRole("link", { name: "Create your account" });
    await expect(link).toBeVisible();
    await expect(page.getByLabel("Email", { exact: true })).toBeVisible(); // sign-in itself unchanged
    await expectNoAxeViolations(page, "sign-in with Create your account");
    await expectNoOverflow(page, "sign-in with Create your account");
    await link.click();
    await expect(page).toHaveURL(/\/control\/sign-in\/create-account$/);
  });

  await test.step("the form: every field, the time zone from the browser, the Terms sentence word for word with its links", async () => {
    await expect(page.getByRole("heading", { level: 1, name: "Create your account" })).toBeVisible();
    await expect(page.getByLabel("Time zone")).not.toHaveValue("");
    const label = page.locator("label").filter({ has: page.getByTestId("sign-up-terms") });
    await expect(label).toHaveText(TERMS_ACCEPTANCE_TEXT);
    await expect(label.getByRole("link", { name: "Terms", exact: true })).toHaveAttribute("href", "/terms");
    await expect(label.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("href", "/privacy");
    await expectNoAxeViolations(page, "create your account");
    await expectNoOverflow(page, "create your account");
  });

  await test.step("submitting sends a code (the same neutral answer for any address)", async () => {
    await fillForm(page, { name: `Wren Walker ${p} (fictional)`, company, email, country: "Singapore", currency: "USD" });
    await page.getByRole("button", { name: "Email me a code" }).click();
    await expect(page.getByTestId("sign-up-sent")).toHaveText("Check your e-mail. If this address can be used for a new account, a 6-digit code is on its way. It works once, for 10 minutes.");
    await expectNoAxeViolations(page, "sign-up code sent");
    await expectNoOverflow(page, "sign-up code sent");
    expect(await owner(`select id from users where email = $1`, [email])).toEqual([]); // nothing yet
  });

  await test.step("a wrong code is refused; the right one creates the account and lands on Get started", async () => {
    const code = await codeFor(email);
    expect(code).toMatch(/^[0-9]{6}$/);
    await page.getByLabel("6-digit code").fill(code === "000000" ? "111111" : "000000");
    await page.getByRole("button", { name: "Create my account" }).click();
    await expect(page.getByTestId("sign-up-error")).toContainText("That code did not work.");
    await page.getByLabel("6-digit code").fill(code!);
    await page.getByRole("button", { name: "Create my account" }).click();
    await expect(page).toHaveURL(/\/control\/merchant\/getting-started$/);
    await expect(page.getByTestId("org-name")).toContainText(company);
    await expect(page.getByTestId("self-serve-welcome")).toBeVisible();
    await expect(page.getByTestId("mfa-grace")).toContainText("Set up two-factor sign-in");
    await expect(page.getByTestId("mfa-grace").getByRole("link", { name: "Set up now" })).toHaveAttribute("href", "/control/security");
    await expect(page.getByTestId("org-switcher")).toBeVisible();
    await expect(page.getByTestId("org-switcher-select").locator("option")).toHaveText([`${company} (current)`, "Sample company (fictional) · Sample"]);
    await expectNoAxeViolations(page, "get started after sign-up");
    await expectNoOverflow(page, "get started after sign-up");
    const [u] = await owner<{ id: string }>(`select id from users where email = $1 and email_verified`, [email]);
    expect(await owner(`select policy_version from terms_acceptances where user_id = $1`, [u.id])).toEqual([{ policy_version: POLICY_VERSION }]);
  });

  await test.step("Setup's first entity starts from the base currency and time zone given at sign-up", async () => {
    await page.goto("/control/merchant/setup");
    await expect(page.getByLabel("Functional currency")).toHaveValue("USD");
    await expect(page.getByLabel("Time zone")).not.toHaveValue("");
  });

  await test.step("the Security page offers a passkey first, an authenticator app as the alternative, and shows the grace period", async () => {
    await page.goto("/control/security");
    await expect(page.getByTestId("mfa-grace-security")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Use a passkey (recommended)" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Set up a passkey" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Or use an authenticator app" })).toBeVisible();
    await expectNoAxeViolations(page, "security during the grace period");
    await expectNoOverflow(page, "security during the grace period");
  });

  await test.step("signing in again later (a new browser) lands in their own organisation, not the sample company", async () => {
    await fresh(page, info);
    await page.getByRole("button", { name: "Email me a sign-in code" }).click();
    await page.getByLabel("E-mail address").fill(email);
    await page.getByRole("button", { name: "Send me a code" }).click();
    await expect(page.getByTestId("email-code-sent")).toBeVisible();
    const m = (await readOutbox(ONBOARDING_E2E.ownerUrl, email)).filter((x) => x.kind === "sign_in_code").at(-1);
    await page.getByLabel("6-digit sign-in code").fill(/code is ([0-9]{6})\./.exec(m!.text)![1]);
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page).toHaveURL(/\/control\/merchant\/getting-started$/);
    await expect(page.getByTestId("org-name")).toContainText(company);
  });

  await test.step("the same address again gets the same answer, an e-mail to sign in instead, and no code", async () => {
    await fresh(page, info, "/control/sign-in/create-account");
    await fillForm(page, { name: "Someone Else (fictional)", company: "Another Co (fictional)", email, country: "United Arab Emirates", currency: "AED" });
    const before = (await mails(email, "sign_up_code")).length;
    await page.getByRole("button", { name: "Email me a code" }).click();
    await expect(page.getByTestId("sign-up-sent")).toHaveText("Check your e-mail. If this address can be used for a new account, a 6-digit code is on its way. It works once, for 10 minutes.");
    expect((await mails(email, "sign_up_code")).length).toBe(before);
    expect((await mails(email, "sign_up_existing")).length).toBe(1);
  });
});

test("Create your account with a password: the password works only after the e-mailed code", async ({ page }, info) => {
  const p = info.project.name;
  const email = `pw-owner-${p}@woolworld-signup.example`;
  await fresh(page, info, "/control/sign-in/create-account");
  await page.getByTestId("sign-up-method-password").check();
  await fillForm(page, { name: `Pat Owner ${p} (fictional)`, company: `Wool World ${p} (fictional)`, email, country: "Australia", currency: "SGD" });
  await page.getByLabel("Password", { exact: true }).fill("fictional-signup-pass-01");
  await expectNoAxeViolations(page, "create your account with a password");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByTestId("sign-up-sent")).toBeVisible();
  // before the code: the password does not sign in (no account exists)
  const early = await page.request.post("/api/auth/sign-in/email", { data: { email, password: "fictional-signup-pass-01" }, headers: { origin: ONBOARDING_E2E.origin } });
  expect(early.status()).toBe(401);
  await page.getByLabel("6-digit code").fill((await codeFor(email))!);
  await page.getByRole("button", { name: "Create my account" }).click();
  await expect(page).toHaveURL(/\/control\/merchant\/getting-started$/);
  // then the password signs in
  await fresh(page, info);
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password").fill("fictional-signup-pass-01");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/control\/merchant\/getting-started$/);
});
