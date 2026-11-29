import { tradeCaseDetail } from "@/server/trade";
import { tradeRead } from "@/server/trade-http";
import { json } from "@/server/http";

export const dynamic = "force-dynamic";

/** One trade case: parties, terms, documents (every version, with its sha256-v1 hash), findings, decisions, payments, timeline. */
export const GET = (req: Request, { params }: { params: Promise<{ id: string }> }) => tradeRead(req, async (ctx) => {
  const d = await tradeCaseDetail(ctx, (await params).id);
  return json(200, JSON.parse(JSON.stringify(d, (_k, v) => (typeof v === "bigint" ? v.toString() : v))));
});
