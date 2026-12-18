/** Test only: a fictional Auditor with a November grant on the Straits merchant (schema owner connection, as the admin CLI). */
import { closeDatabase, database } from "../../src/server/db/client";
import { createUser, grantAuditor } from "../../src/server/admin";
import { MERCHANT_SEED_ORGS } from "../../src/server/merchant-seed";

async function main() {
  const email = process.argv[2], pw = process.env.CLEARLINE_SEED_PASSWORD;
  if (!email || !pw || pw.length < 12) throw new Error("usage: auditor-grant-cli.ts <email> (CLEARLINE_SEED_PASSWORD ≥ 12 chars)");
  await createUser(database(), { email, name: `${email.split("@")[0]} (fictional)`, password: pw });
  const g = await grantAuditor(database(), { orgSlug: MERCHANT_SEED_ORGS.sg.slug, email, from: "2026-11", to: "2026-11",
    expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(), grantedBy: "e2e" });
  console.log(JSON.stringify(g));
  await closeDatabase();
}
main().catch(async (e) => { console.error(e instanceof Error ? e.message : e); await closeDatabase(); process.exit(1); });
