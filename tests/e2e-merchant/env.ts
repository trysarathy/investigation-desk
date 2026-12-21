/**
 * Test-only configuration for the rc6 merchant reconciliation browser suite: its own database and port so it never
 * shares state with the rc5 Control suite or another worktree. Every value is a fictional, test-only string.
 */
import path from "node:path";
import { generateKeyPairSync } from "node:crypto";
import { testDeployEnv } from "../deploy-env";
const PORT = Number(process.env.CLEARLINE_MERCHANT_E2E_PORT ?? 3207);
export const MERCHANT_E2E = {
  port: PORT,
  origin: `http://127.0.0.1:${PORT}`,
  ownerUrl: process.env.CLEARLINE_MERCHANT_E2E_OWNER_URL ?? "postgres://clearline_owner:devowner_pw@127.0.0.1:54329/clearline_e2e_rc6u",
  runtimeUrl: process.env.CLEARLINE_MERCHANT_E2E_RUNTIME_URL ?? "postgres://clearline_runtime:devruntime_pw@127.0.0.1:54329/clearline_e2e_rc6u",
  /** v1/email-access part C: the provisioning login (invitation acceptance), on the same database as the runtime URL. */
  provisioningUrl: process.env.CLEARLINE_MERCHANT_E2E_PROVISIONING_URL
    ?? (process.env.CLEARLINE_MERCHANT_E2E_RUNTIME_URL ?? "postgres://clearline_runtime:devruntime_pw@127.0.0.1:54329/clearline_e2e_rc6u").replace(/\/\/clearline_runtime:[^@]*@/, "//clearline_provisioning:devprov_pw@"),
  /** Test-only Better Auth secret (40 characters). Never use it outside this suite. */
  authSecret: "test-only-e2e-secret-not-for-deploy-0001",
  password: process.env.CLEARLINE_E2E_PASSWORD ?? "fictional-e2e-pass-01",
  /** rc7 upload storage for this suite: its own folder, and a test-only key (32 bytes) so files are encrypted as in production. */
  uploadDir: process.env.CLEARLINE_MERCHANT_E2E_UPLOAD_DIR ?? `.data/e2e-merchant-uploads-${PORT}`,
  uploadKey: Buffer.from("test-only-e2e-upload-key-0000001", "utf8").toString("base64"),
  /** rc7 phase 2: the recorded chain data the server's verify step reads (written by the live seed from the synthetic world). */
  chainRecording: path.resolve(process.env.CLEARLINE_MERCHANT_E2E_CHAIN_RECORDING ?? `.data/e2e-merchant-chain-${PORT}.json`),
} as const;

/**
 * v4 M5: a fictional master key, so this suite runs with field encryption on, as a hosted deployment does (a webhook's signing
 * secret is only ever stored sealed). Set on the process too: the seeds and the server must use the same key.
 */
process.env.CLEARLINE_KMS_KEYS ??= `e2e:${Buffer.from("fictional-test-master-key-000002").toString("base64")}`;

/** ledger-grade: a pack signing key generated when the suite starts (never stored), so the signed paths run in the browser too. */
const PACK_SIGNING_KEY = String(generateKeyPairSync("ed25519").privateKey.export({ format: "pem", type: "pkcs8" }));

export function merchantServerEnv(): Record<string, string> {
  return {
    CLEARLINE_CONTROL_PILOT: "1",
    DATABASE_URL: MERCHANT_E2E.runtimeUrl,
    DATABASE_PROVISIONING_URL: MERCHANT_E2E.provisioningUrl,
    BETTER_AUTH_SECRET: MERCHANT_E2E.authSecret,
    CLEARLINE_ORIGIN: MERCHANT_E2E.origin,
    NEXT_TELEMETRY_DISABLED: "1",
    CLEARLINE_UPLOAD_DIR: MERCHANT_E2E.uploadDir,
    // v1 overnight: CLEARLINE_MERCHANT_E2E_UPLOAD_STORE=postgres runs the journeys with uploaded files kept in PostgreSQL
    ...(process.env.CLEARLINE_MERCHANT_E2E_UPLOAD_STORE ? { CLEARLINE_UPLOAD_STORE: process.env.CLEARLINE_MERCHANT_E2E_UPLOAD_STORE } : {}),
    CLEARLINE_UPLOAD_KEY: MERCHANT_E2E.uploadKey,
    CLEARLINE_KMS_KEYS: process.env.CLEARLINE_KMS_KEYS!,
    CLEARLINE_PACK_SIGNING_KEY: PACK_SIGNING_KEY,
    CLEARLINE_CHAIN_RECORDING: MERCHANT_E2E.chainRecording,
    // v1/ledger-grade part 6: the trade finance module, when the suite runs with it (CLEARLINE_TRADE_FINANCE=1)
    ...(process.env.CLEARLINE_TRADE_FINANCE === "1" ? { CLEARLINE_TRADE_FINANCE: "1" } : {}),
    // v1/email-access: the design gate shows the sign-in page with "Email me a sign-in code" on (local outbox; Google
    // stays off here because "Sign in with Google" would also match the suites' "Sign in" button)
    ...(process.env.CLEARLINE_SCREENS === "1" ? { CLEARLINE_EMAIL_SENDER: "outbox" } : {}),
    // v1/email-access part B: the platform console and its sample company, when the suite runs with CLEARLINE_SAMPLE_COMPANY=1
    ...(process.env.CLEARLINE_SAMPLE_COMPANY === "1" ? { CLEARLINE_PLATFORM_CONSOLE: "1" } : {}),
    // v1/self-serve part A: "Create your account", when the suite runs with CLEARLINE_SELF_SIGNUP=1 (codes via the outbox), and the Terms/Privacy footer links (part 4)
    ...(process.env.CLEARLINE_SELF_SIGNUP === "1" ? { CLEARLINE_SELF_SIGNUP: "1", CLEARLINE_EMAIL_SENDER: "outbox" } : {}),
    // v1/self-serve part B: the Settings meters and the console's Sign-ups section in the design gate (CLEARLINE_SELF_SERVE_SCREENS=1)
    ...(process.env.CLEARLINE_SELF_SERVE_SCREENS === "1" ? { CLEARLINE_PLATFORM_CONSOLE: "1" } : {}),
    // v1 #165: a production server refuses to start without it
    CLEARLINE_DEPLOY_ENV: testDeployEnv(),
  };
}
