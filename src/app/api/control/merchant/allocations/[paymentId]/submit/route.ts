import { submitAllocations } from "@/server/allocations";
import { mutate } from "@/server/control-http";
import { json } from "@/server/http";

export const dynamic = "force-dynamic";

/** Submit a payment's draft allocation set for a different approver's decision (body: {}). */
export const POST = (req: Request, { params }: { params: Promise<{ paymentId: string }> }) => mutate(req, async (ctx, _body, key) => {
  const r = await submitAllocations(ctx, decodeURIComponent((await params).paymentId), key);
  return json(r.status, { ...r.body, replayed: r.replayed });
});
