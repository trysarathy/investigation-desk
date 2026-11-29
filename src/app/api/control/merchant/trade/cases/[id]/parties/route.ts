import { addTradeParty, PartyInput } from "@/server/trade";
import { tradeMutate } from "@/server/trade-http";
import { json } from "@/server/http";

export const dynamic = "force-dynamic";

/** Record a party of the trade (a new row; the latest per role is shown). */
export const POST = (req: Request, { params }: { params: Promise<{ id: string }> }) => tradeMutate(req, async (ctx, body, key) => {
  const r = await addTradeParty(ctx, (await params).id, PartyInput.parse(body), key);
  return json(r.status, { ...r.body, replayed: r.replayed });
});
