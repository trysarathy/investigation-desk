import { createTradeCase, listTradeCases, NewTradeCase } from "@/server/trade";
import { tradeMutate, tradeRead } from "@/server/trade-http";
import { json } from "@/server/http";

export const dynamic = "force-dynamic";

/** Trade cases (CLEARLINE_TRADE_FINANCE=1 only). */
export const GET = (req: Request) => tradeRead(req, async (ctx) => json(200, { cases: await listTradeCases(ctx) }));

/** Open a trade case (Finance or Payment Operations). */
export const POST = (req: Request) => tradeMutate(req, async (ctx, body, key) => {
  const r = await createTradeCase(ctx, NewTradeCase.parse(body), key);
  return json(r.status, { ...r.body, replayed: r.replayed });
});
