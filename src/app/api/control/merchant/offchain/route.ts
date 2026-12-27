import { mutate } from "@/server/control-http";
import { json } from "@/server/http";
import { importOffchainCsv } from "@/server/offchain-transfers";

export const dynamic = "force-dynamic";

/**
 * B240: Finance or Payment Operations uploads a custodian's or exchange's transaction-history CSV for an entity in their
 * scope (offchain-transfers.ts, B239). The whole file is refused when any line is wrong; nothing calls the source.
 */
export const POST = (req: Request) => mutate(req, async (ctx, body, key) => {
  const r = await importOffchainCsv(ctx, body as never, key);
  return json(r.status, { ...r.body, replayed: r.replayed });
});
