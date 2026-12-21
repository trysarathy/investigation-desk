import { mutate } from "@/server/control-http";
import { json } from "@/server/http";
import { proposeRate } from "@/server/rates";

export const dynamic = "force-dynamic";

/** Payment Operations or Finance proposes an exchange rate (rates.ts). Nothing is recorded until a different Approver approves it. */
export const POST = (req: Request) => mutate(req, async (ctx, body, key) => {
  const r = await proposeRate(ctx, body as never, key);
  return json(r.status, { ...r.body, replayed: r.replayed });
});
