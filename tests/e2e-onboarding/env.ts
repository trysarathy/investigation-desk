/**
 * Test-only configuration for the v1 phase 1.1 onboarding browser suite (platform console, invitation, setup wizard):
 * its own database and port; invitation emails go to the local outbox table (read by the suite as the owner). Every value is a fictional, test-only string.
 */
const PORT = Number(process.env.CLEARLINE_ONBOARDING_E2E_PORT ?? 4061);
const DB = process.env.CLEARLINE_ONBOARDING_E2E_DB ?? "clearline_xb1_e2e";
export const ONBOARDING_E2E = {
  port: PORT,
  origin: `http://127.0.0.1:${PORT}`,
  ownerUrl: process.env.CLEARLINE_ONBOARDING_E2E_OWNER_URL ?? `postgres://clearline_owner:devowner_pw@127.0.0.1:54329/${DB}`,
  runtimeUrl: process.env.CLEARLINE_ONBOARDING_E2E_RUNTIME_URL ?? `postgres://clearline_runtime:devruntime_pw@127.0.0.1:54329/${DB}`,
  provisioningUrl: process.env.CLEARLINE_ONBOARDING_E2E_PROVISIONING_URL ?? `postgres://clearline_provisioning:devprov_pw@127.0.0.1:54329/${DB}`,
  /** Test-only Better Auth secret (40 characters). Never use it outside this suite. */
  authSecret: "test-only-e2e-secret-not-for-deploy-0001",
  password: "fictional-e2e-pass-01",
  /** B272: every error the server catches while rendering, one scrubbed JSON line each (src/server/ops/errors.ts). */
  serverErrorFile: process.env.CLEARLINE_ONBOARDING_E2E_ERROR_FILE ?? `test-results/onboarding-server-errors-${PORT}.jsonl`,
} as const;

export function onboardingServerEnv(): Record<string, string> {
  return {
    CLEARLINE_CONTROL_PILOT: "1",
    DATABASE_URL: ONBOARDING_E2E.runtimeUrl,
    DATABASE_PROVISIONING_URL: ONBOARDING_E2E.provisioningUrl,
    BETTER_AUTH_SECRET: ONBOARDING_E2E.authSecret,
    CLEARLINE_ORIGIN: ONBOARDING_E2E.origin,
    CLEARLINE_PLATFORM_CONSOLE: "1",
    CLEARLINE_EMAIL_SENDER: "outbox",
    // v1/self-serve part A: "Create your account" is on in this suite (tests/e2e-onboarding/self-signup.spec.ts)
    CLEARLINE_SELF_SIGNUP: "1",
    // v4 P3: uploads as on the live app (Vercel): kept in PostgreSQL, sealed with a key (this one is fictional, test only)
    CLEARLINE_UPLOAD_STORE: "postgres",
    CLEARLINE_UPLOAD_KEY: Buffer.from("test-only-e2e-upload-key-0000001", "utf8").toString("base64"),
    NEXT_TELEMETRY_DISABLED: "1",
    // B272: a page that answers 200 but threw while rendering part of itself is written here, so a spec can fail on it
    CLEARLINE_ERROR_TRACKER: "file",
    CLEARLINE_ERROR_LOG_FILE: ONBOARDING_E2E.serverErrorFile,
  };
}
