import { spawnSync } from "node:child_process";
import { Pool } from "pg";
import { ONBOARDING_E2E } from "./env";

export const SAMPLE = "e2e-sample-company";
export async function owner<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const pool = new Pool({ connectionString: ONBOARDING_E2E.ownerUrl, max: 1 });
  try { return (await pool.query(text, params)).rows as T[]; } finally { await pool.end(); }
}

/**
 * A current sample company (fictional data), for new organisations' Viewer membership and for the public demo: the
 * sample seed through the real admin CLI, then marked as the platform's sample company (as the console's builder would).
 */
export async function ensureSampleCompany() {
  if ((await owner(`select 1 from sample_companies where retired_at is null`)).length) return;
  const env = { ...process.env, DATABASE_URL: ONBOARDING_E2E.ownerUrl, DATABASE_OWNER_URL: ONBOARDING_E2E.ownerUrl, CLEARLINE_ORIGIN: ONBOARDING_E2E.origin };
  const r = spawnSync("npx", ["tsx", "--conditions=react-server", "scripts/control/admin.ts", "create-org", SAMPLE, "Sample company (fictional)", "sample"], { env, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`create-org failed: ${r.stderr || r.stdout}`);
  await owner(`update organizations set data_mode = 'sample_company', fictional = true where slug = $1`, [SAMPLE]);
  await owner(`insert into sample_companies (org_id, code, created_by, units_done, units_total, finished_at)
    select o.id, 'e2esmpl1', u.id, 1, 1, now() from organizations o, users u where o.slug = $1 and u.email = 'operator@platform.example'`, [SAMPLE]);
}
