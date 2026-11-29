import { decideTradeFinding, FindingDecision } from "@/server/trade";
import { tradeMutate } from "@/server/trade-http";
import { json } from "@/server/http";

export const dynamic = "force-dynamic";

/** The examiner's decision on a possible discrepancy: accept or reject, with a reason (an Approver who uploaded none of the case's documents). Final. */
export const POST = (req: Request, { params }: { params: Promise<{ id: string }> }) => tradeMutate(req, async (ctx, body, key) => {
  const r = await decideTradeFinding(ctx, (await params).id, FindingDecision.parse(body), key);
  return json(r.status, { ...r.body, replayed: r.replayed });
});
