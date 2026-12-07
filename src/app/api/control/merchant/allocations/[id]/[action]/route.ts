import { ReleaseInput, confirmAllocation, releaseAllocation } from "@/server/allocations";
import { mutate } from "@/server/control-http";
import { json } from "@/server/http";

export const dynamic = "force-dynamic";

/** B3: an Approver confirms another person's allocation (body: {}), or a preparer or Approver releases one (body: { reason }). */
export const POST = (req: Request, { params }: { params: Promise<{ id: string; action: string }> }) => mutate(req, async (ctx, body, key) => {
  const { id, action } = await params;
  if (action === "confirm") { const r = await confirmAllocation(ctx, decodeURIComponent(id), key); return json(r.status, { ...r.body, replayed: r.replayed }); }
  if (action === "release") { const r = await releaseAllocation(ctx, decodeURIComponent(id), ReleaseInput.parse(body), key); return json(r.status, { ...r.body, replayed: r.replayed }); }
  return json(404, { error: { code: "NOT_FOUND", message: "Not found." } });
});
