import { z } from "zod";
import { runReconciliation } from "@/server/merchant";
import { mutate } from "@/server/control-http";
import { json } from "@/server/http";

export const dynamic = "force-dynamic";
// Vercel Hobby's function limit. A live run's chain reads share 30 s (src/lib/clearline/merchant/chain/budget.ts), so
// the run finishes inside it; what the chain could not answer in time is retried on the next run.
export const maxDuration = 60;

const Body = z.object({ entityId: z.string().min(1).max(64) }).strict();

/** Reconcile one entity's ingested rows (Payment Operations or Finance). An identical rerun changes nothing. */
export const POST = (req: Request) => mutate(req, async (ctx, body, key) => {
  const r = await runReconciliation(ctx, Body.parse(body).entityId, key);
  return json(r.status, { ...r.body, replayed: r.replayed });
});
