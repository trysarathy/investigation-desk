import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { expectNoAxeViolations, expectNoOverflow } from "../e2e-merchant/helpers";
import { ONBOARDING_E2E } from "./env";
import { ensureSampleCompany, owner } from "./sample-company";
import { lastInvitation, readOutbox } from "../support/email-outbox";

/*
 * v4 P3: a real company signs up and follows How to get started from start to finish, on desktop and on a phone, only
 * through the screens: add the company, paste a wallet, invite Finance and an Approver, upload an invoice file, run,
 * and see the results. The next step always has one button that works for that person's role. Live chain reads are off
 * in this suite, so no payment is found; matching itself is covered on PostgreSQL. Fictional companies and people only.
 */
const START = "/control/merchant/getting-started";
const PW = "fictional-start-pass-01";
const INVOICES = "Invoice Number,Amount,Currency,Status,Invoice Date\nINV-1001,1250.00,USD,open,2026-12-01\nINV-1002,980.50,USD,open,2026-12-02\n";
let n = 0;
async function fresh(page: Page, info: TestInfo, path: string) {
  n += 1;
  await page.context().clearCookies();
  await page.context().setExtraHTTPHeaders({ "x-forwarded-for": `198.18.${info.project.name === "mobile" ? 31 : 30}.${n}` });
  await page.goto("about:blank"); // two invitation links differ only after the #, which alone would not load the page
  await page.goto(path);
}
const next = (page: Page) => page.locator('[data-testid^="start-step-"][data-state="next"]');
async function atStep(page: Page, key: string, done: number) {
  await page.goto(START);
  await expect(next(page)).toHaveAttribute("data-testid", `start-step-${key}`);
  await expect(page.getByTestId("start-progress")).toContainText(`${done} of 7 steps done`);
}
async function screen(page: Page, info: TestInfo, name: string) {
  await expectNoAxeViolations(page, name);
  await expectNoOverflow(page, name);
  if (process.env.CLEARLINE_SCREENS_DIR) await page.screenshot({ path: `${process.env.CLEARLINE_SCREENS_DIR}/${name}-${info.project.name}.png`, fullPage: true });
}
/** Both themes, dark first (the default). */
async function bothThemes(page: Page, info: TestInfo, name: string) {
  await screen(page, info, name);
  await page.getByTestId("theme-toggle").first().click();
  await screen(page, info, `${name}-light`);
  await page.getByTestId("theme-toggle").first().click();
}
async function invite(page: Page, email: string, role: string) {
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Role", { exact: true }).selectOption({ label: role });
  await page.getByRole("button", { name: "Create invitation link" }).click();
  await expect.poll(async () => (await readOutbox(ONBOARDING_E2E.ownerUrl, email)).length).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Done", exact: true }).click(); // the form comes back for the next person
  await expect(page.getByLabel("Email", { exact: true })).toBeVisible();
}
async function accept(page: Page, info: TestInfo, email: string, name: string) {
  const { token } = await lastInvitation(ONBOARDING_E2E.ownerUrl, email);
  await fresh(page, info, `/control/invite#token=${token}`);
  await page.getByLabel("Your name").fill(name);
  await page.getByLabel("Choose a password").fill(PW);
  await page.getByLabel("Repeat the password").fill(PW);
  await page.getByRole("button", { name: "Accept invitation" }).click();
  await expect(page.getByTestId("invite-accepted")).toContainText("Your account is ready.");
}
async function signIn(page: Page, info: TestInfo, email: string) {
  await fresh(page, info, "/control/sign-in");
  await page.getByLabel("Work email", { exact: true }).fill(email);
  await page.getByLabel("Password").fill(PW);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).not.toHaveURL(/\/control\/sign-in$/);
}

test.use({ actionTimeout: 20_000 });
test.beforeAll(ensureSampleCompany);

test("a new company goes from sign-up to its first reconciliation, one step at a time", async ({ page }, info) => {
  const p = info.project.name, admin = `admin-${p}@start.example`, finance = `finance-${p}@start.example`, approver = `approver-${p}@start.example`, auditor = `auditor-${p}@start.example`;

  await test.step("sign up", async () => {
    await fresh(page, info, "/control/sign-in/create-account");
    await page.getByTestId("sign-up-method-password").check();
    await page.getByLabel("Your name").fill(`Ada Admin ${p} (fictional)`);
    await page.getByLabel("Company").fill(`Start Here ${p} (fictional)`);
    await page.getByLabel("Country").selectOption({ label: "Singapore" });
    await page.getByLabel("Base currency").selectOption("USD");
    await page.getByLabel("Work e-mail address").fill(admin);
    await page.getByLabel("Password", { exact: true }).fill(PW);
    await page.getByTestId("sign-up-terms").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByTestId("sign-up-sent")).toBeVisible();
    const mail = (await readOutbox(ONBOARDING_E2E.ownerUrl, admin)).filter((x) => x.kind === "sign_up_code").at(-1)!;
    await page.getByLabel("6-digit code").fill(/code is ([0-9]{6})\./.exec(mail.text)![1]);
    await page.getByRole("button", { name: "Create my account" }).click();
    await expect(page).toHaveURL(new RegExp(`${START}$`));
    await atStep(page, "entity", 0);
    await screen(page, info, "start-new");
  });

  await test.step("before the company is added, every screen says what to do next", async () => {
    for (const path of ["", "/uploads", "/wallets", "/runs", "/month-end", "/accounting", "/reports", "/evidence"]) {
      await page.goto(`/control/merchant${path}`);
      const empty = page.getByText("Your company is not added yet.");
      if (path === "/uploads") await expect(page.getByRole("link", { name: "invite a Finance person" })).toBeVisible();
      else { await expect(empty, path).toBeVisible(); await expect(page.getByRole("link", { name: "Add it in Setup" }), path).toBeVisible(); }
      await expectNoAxeViolations(page, `no company ${path}`);
      await expectNoOverflow(page, `no company ${path}`);
    }
  });

  await test.step("1: add the company", async () => {
    await page.goto(START);
    await page.getByTestId("start-next").click();
    await expect(page).toHaveURL(/setup\?step=entities$/);
    await page.getByLabel("Entity code").fill("SG-OPS");
    await page.getByLabel("Legal name").fill(`Start Here ${p} Pte Ltd (fictional)`);
    await page.getByRole("button", { name: "Add entity" }).click();
    await expect(page.getByTestId("entity-row")).toHaveCount(1);
    await atStep(page, "wallets", 1);
  });

  await test.step("2: paste a wallet", async () => {
    await page.getByTestId("start-next").click();
    await expect(page).toHaveURL(/\/wallets$/);
    const add = page.getByTestId("add-wallet");
    await add.locator("summary").click();
    // B217: the closed "Import CSV" form on the same page has its own Entity field
    await add.getByLabel("Entity", { exact: true }).selectOption("SG-OPS");
    await page.getByLabel("Wallet addresses").fill(`0x${(p === "mobile" ? "a1b2c3d4e5" : "b2c3d4e5f6").repeat(4)}`);
    await page.getByLabel("Label", { exact: true }).fill("Customer receipts");
    await page.getByRole("button", { name: "Save wallets" }).click();
    await expect(page.getByTestId("wallets-count")).toHaveText("1");
    await atStep(page, "team", 2);
  });

  await test.step("3: invite Finance and an Approver", async () => {
    await page.getByTestId("start-next").click();
    await expect(page).toHaveURL(/\/admin#invite-h$/);
    await invite(page, finance, "Finance");
    await invite(page, approver, "Approver");
    // v4 B268 (drizzle/0148): the Admin can also invite an Auditor; the note says where months are given, and the
    // accepted Auditor holds no grant, so sees no month until an Admin gives months on Evidence > Auditor access
    await expect(page.getByLabel("Role", { exact: true }).locator("option", { hasText: "Auditor" })).toHaveCount(1);
    await expect(page.getByRole("link", { name: "Evidence > Auditor access" })).toHaveAttribute("href", "/control/merchant/evidence#auditor-access");
    await invite(page, auditor, "Auditor");
    await accept(page, info, finance, `Fin ${p} (fictional)`);
    await accept(page, info, approver, `App ${p} (fictional)`);
    await accept(page, info, auditor, `Aud ${p} (fictional)`);
    const aud = await owner<{ role: string; grants: number }>(
      `select m.role, (select count(*)::int from auditor_grants g where g.user_id = m.user_id) as grants
         from organization_memberships m join users u on u.id = m.user_id where u.email = $1 and m.revoked_at is null`, [auditor]);
    expect(aud).toEqual([{ role: "auditor", grants: 0 }]);
    await signIn(page, info, admin);
    await atStep(page, "mfa", 3);
    await screen(page, info, "start-admin");
  });

  await test.step("5: Finance uploads the invoices", async () => {
    await signIn(page, info, finance);
    await page.goto(START);
    await expect(next(page)).toHaveAttribute("data-testid", "start-step-invoices");
    await bothThemes(page, info, "start-finance");
    await page.getByTestId("start-next").click();
    await expect(page).toHaveURL(/\/uploads$/);
    await page.getByRole("radio", { name: /^Orders or invoices/ }).check();
    await expect(async () => {
      await page.getByLabel("File", { exact: true }).setInputFiles({ name: "invoices.csv", mimeType: "text/csv", buffer: Buffer.from(INVOICES) });
      await expect(page.getByText("Selected: invoices.csv")).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    await page.getByRole("button", { name: "Upload file" }).click();
    await expect(page).toHaveURL(/\/uploads\/[0-9a-f-]{36}$/);
    // the file gives days without a time, as most invoice exports do: the screen asks for the time zone, never assumes it
    await page.getByLabel("Time zone of the dates in Invoice Date").selectOption("480");
    await expect(page.getByText("each invoice counts from the start of its day")).toBeVisible();
    await page.getByRole("button", { name: "Confirm mapping" }).click();
    await expect(page.getByRole("status").filter({ hasText: /Mapping confirmed/ }).first()).toBeVisible();
    await page.getByRole("button", { name: /^Validate every row$/ }).click();
    await expect(page.getByRole("status").filter({ hasText: /^Validated 2 rows: 2 accepted/ }).first()).toBeVisible();
    await page.getByLabel("Reason for your decision").fill("Checked against our invoice list.");
    await page.getByRole("button", { name: "Confirm upload" }).click();
    await expect(page.getByTestId("upload-status")).toHaveText("Confirmed");
    await page.getByRole("button", { name: "Bring into reconciliation" }).click();
    await expect(page.getByTestId("upload-status")).toHaveText("In reconciliation");
  });

  await test.step("6: run, then see the results", async () => {
    await page.goto(START);
    await expect(next(page)).toHaveAttribute("data-testid", "start-step-run");
    await page.getByTestId("start-next").click();
    await page.getByRole("button", { name: "Run reconciliation for SG-OPS" }).click();
    await expect(page.getByRole("status").filter({ hasText: /^Reconciled 0 payments for .*: no payment .* has been found yet\. Your invoices stay open/ }).first()).toBeVisible();
    await page.goto(START);
    await expect(next(page)).toHaveAttribute("data-testid", "start-step-review");
    await page.getByTestId("start-next").click();
    await expect(page).toHaveURL(/\/reconciliation$/);
    await expect(page.getByText("INV-1001").first()).toBeVisible();
    await screen(page, info, "start-results");
    await page.goto("/control/merchant/invoices");
    await expect(page.getByText("INV-1002").first()).toBeVisible();
  });

  const [w] = await owner<{ n: number }>("select count(*)::int as n from entity_wallets w join organizations o on o.id = w.org_id where o.name = $1", [`Start Here ${p} (fictional)`]);
  expect(w.n).toBe(1);
});
