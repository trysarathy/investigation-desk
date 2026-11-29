/** Test only: seeds the fictional trade cases (tests/e2e-merchant/trade-seed.ts). Runs on the runtime login, like the server. */
import { closeDatabase } from "../../src/server/db/client";
import { seedTrade } from "./trade-seed";

async function main() {
  const owner = process.env.CLEARLINE_TRADE_SEED_OWNER_URL;
  if (!owner) throw new Error("set CLEARLINE_TRADE_SEED_OWNER_URL");
  await seedTrade(owner);
  await closeDatabase();
}
main().catch(async (e) => { console.error(e instanceof Error ? e.message : e); await closeDatabase(); process.exit(1); });
