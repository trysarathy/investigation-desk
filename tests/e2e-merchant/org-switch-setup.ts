import { spawnSync } from "node:child_process";
import { ownerQuery } from "./db";
import { MERCHANT_E2E } from "./env";

/**
 * v1/email-access part C test set-up: a sample company (data mode 'sample_company', drizzle/0095) made directly in the
 * test database, independent of the sample-company builder, and people in it and the fictional live merchant.
 */
export const SAMPLE = { slug: "sample-co-e2e", name: "Sample company (fictional)" } as const;
// the fictional live merchant of tests/e2e-merchant/live-seed.ts (not imported: it loads server code)
export const LIVE = { merchant: { slug: "kestrelbay-live", name: "Kestrelbay Synthetic (fictional, live)" } } as const;

export function admin(args: string[], env: Record<string, string> = {}) {
  const r = spawnSync("npx", ["tsx", "--conditions=react-server", "scripts/control/admin.ts", ...args], { env: { ...process.env, DATABASE_URL: MERCHANT_E2E.ownerUrl, ...env }, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`admin ${args[0]} failed: ${r.stderr || r.stdout}`);
}

/** The sample company's id (created on first use). */
export async function sampleCompany(): Promise<string> {
  if (!(await ownerQuery(`select 1 from organizations where slug = $1`, [SAMPLE.slug])).length) {
    admin(["create-org", SAMPLE.slug, SAMPLE.name, "live"]);
    await ownerQuery(`update organizations set data_mode = 'sample_company' where slug = $1`, [SAMPLE.slug]);
  }
  return (await ownerQuery<{ id: string }>(`select id from organizations where slug = $1`, [SAMPLE.slug]))[0].id;
}

/** A Viewer in the sample company and the live merchant (created on first use). */
export async function twoOrgPerson(email: string) {
  await sampleCompany();
  if ((await ownerQuery(`select 1 from users where email = $1`, [email])).length) return;
  admin(["create-user", email, "Two Orgs (fictional)"], { CLEARLINE_NEW_PASSWORD: MERCHANT_E2E.password });
  admin(["grant", LIVE.merchant.slug, email, "viewer"]);
  admin(["grant", SAMPLE.slug, email, "viewer"]);
}
