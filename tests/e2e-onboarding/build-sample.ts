/**
 * Test only (onboarding browser suite): builds the CURRENT sample company, the 60-day Kestrelbay world, through the
 * console's own code path: createSampleCompany as the fictional platform operator, then stepSampleCompany until it
 * is finished (each step runs as the sample builder service account, as on the live app). Run by
 * ./sample-company.ts with the suite's server settings; it prints one JSON line and touches only the suite's database.
 *   npx tsx --conditions=react-server tests/e2e-onboarding/build-sample.ts <operator user id> <operator email>
 */
import { createSampleCompany, stepSampleCompany } from "../../src/server/sample-company/platform";

async function main() {
  const [userId, email] = process.argv.slice(2);
  if (!userId || !email) throw new Error("usage: build-sample.ts <operator user id> <operator email>");
  const operator = { userId, name: "Platform Operator (fictional)", email };
  const t0 = Date.now();
  const { orgId, slug } = await createSampleCompany(operator);
  for (let i = 0; i < 400; i++) {
    const r = await stepSampleCompany(operator, { orgId }, { budgetMs: 20_000 });
    if (r.finished) {
      console.log(JSON.stringify({ orgId, slug, unitsDone: r.unitsDone, ms: Date.now() - t0 }));
      process.exit(0);
    }
  }
  throw new Error("the sample company build did not finish in 400 steps");
}
main().catch((e) => { console.error(e instanceof Error ? `${e.name}: ${e.message}` : String(e)); process.exit(1); });
