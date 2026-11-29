import { RunCheck, runTradeCrossCheck } from "@/server/trade";
import { tradeMutate } from "@/server/trade-http";
import { json } from "@/server/http";

export const dynamic = "force-dynamic";

/** Run the cross-check of the latest documents against the latest terms: possible discrepancies for an examiner, never a compliance decision. */
export const POST = (req: Request, { params }: { params: Promise<{ id: string }> }) => tradeMutate(req, async (ctx, body, key) => {
  const r = await runTradeCrossCheck(ctx, (await params).id, RunCheck.parse(body), key);
  return json(r.status, { ...r.body, replayed: r.replayed });
});
