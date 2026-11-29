import { saveManualTerms } from "@/server/trade";
import { tradeMutate } from "@/server/trade-http";
import { json } from "@/server/http";

export const dynamic = "force-dynamic";

/** Enter the credit's terms by hand (a new version of the terms). */
export const POST = (req: Request, { params }: { params: Promise<{ id: string }> }) => tradeMutate(req, async (ctx, body, key) => {
  const r = await saveManualTerms(ctx, (await params).id, body as Parameters<typeof saveManualTerms>[2], key);
  return json(r.status, { ...r.body, replayed: r.replayed });
});
