import { linkTradePayment, PaymentLink } from "@/server/trade";
import { tradeMutate } from "@/server/trade-http";
import { json } from "@/server/http";

export const dynamic = "force-dynamic";

/** Link a payment record (a reconciled payment, a bank line or a stablecoin transfer) to the trade case. Moves no money. */
export const POST = (req: Request, { params }: { params: Promise<{ id: string }> }) => tradeMutate(req, async (ctx, body, key) => {
  const r = await linkTradePayment(ctx, (await params).id, PaymentLink.parse(body), key);
  return json(r.status, { ...r.body, replayed: r.replayed });
});
