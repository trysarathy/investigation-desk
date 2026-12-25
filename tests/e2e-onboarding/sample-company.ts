import { spawnSync } from "node:child_process";
import { Pool } from "pg";
import { ONBOARDING_E2E, onboardingServerEnv } from "./env";

export async function owner<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const pool = new Pool({ connectionString: ONBOARDING_E2E.ownerUrl, max: 1 });
  try { return (await pool.query(text, params)).rows as T[]; } finally { await pool.end(); }
}

/**
 * The current sample company for this suite (new organisations' Viewer membership and the public demo): the full
 * 60-day Kestrelbay world (fictional), built by the console's own code path (./build-sample.ts: create as the
 * platform operator, then step until finished, each step as the sample builder service account). So the public demo
 * test walks real records (payments, exceptions, batches, uploads), not an empty company. Built once per database.
 */
export async function ensureSampleCompany() {
  if ((await owner(`select 1 from sample_companies where retired_at is null and finished_at is not null`)).length) return;
  const [op] = await owner<{ id: string; email: string }>(`select id, email from users where email = 'operator@platform.example'`);
  if (!op) throw new Error("the suite's platform operator is missing (global-setup)");
  // exactly the suite server's settings: the merchant helpers this suite imports set a test KMS key in this process,
  // which the onboarding server does not have (it would then fail to read what the build sealed)
  const env: NodeJS.ProcessEnv = { ...process.env, ...onboardingServerEnv() };
  delete env.CLEARLINE_KMS_KEYS;
  const r = spawnSync("npx", ["tsx", "--conditions=react-server", "tests/e2e-onboarding/build-sample.ts", op.id, op.email], { env, encoding: "utf8", timeout: 600_000 });
  if (r.status !== 0) throw new Error(`sample company build failed: ${r.stderr || r.stdout}`);
  // the console makes the operator the new company's Admin; the other specs start from an operator with no
  // organisation (onboarding.spec.ts: they land on the console, not on MFA enrolment), so that one membership ends here
  await owner(`update organization_memberships m set revoked_at = now() from sample_companies c
    where c.org_id = m.org_id and c.retired_at is null and m.user_id = $1 and m.revoked_at is null`, [op.id]);
}
