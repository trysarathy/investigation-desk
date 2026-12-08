import { saveAllocationDraft } from "@/server/allocations";
import { mutate } from "@/server/control-http";
import { json } from "@/server/http";

export const dynamic = "force-dynamic";

/** Payment Operations or Finance replaces a payment's draft allocation set (body: { allocations: [{ orderId, amount }], ruleId }). Nothing is approved here. */
export const POST = (req: Request, { params }: { params: Promise<{ paymentId: string }> }) => mutate(req, async (ctx, body, key) => {
  const r = await saveAllocationDraft(ctx, decodeURIComponent((await params).paymentId), body as never, key);
  return json(r.status, { ...r.body, replayed: r.replayed });
});
