import { z } from "zod";
import { recheckPayment } from "@/server/chain-checks";
import { mutate } from "@/server/control-http";
import { json } from "@/server/http";

export const dynamic = "force-dynamic";

/** feat/chain-live: "Re-check chain" on a payment: queue a chain check for it now (Payment Operations or Finance). */
export const POST = (req: Request) => mutate(req, async (ctx, body) => {
  const r = await recheckPayment(ctx, z.object({ orderId: z.string().min(1).max(128) }).strict().parse(body).orderId);
  return json(r.status, r.body);
});
