import { setOrgDepth } from "@/server/org-depths";
import { mutate } from "@/server/control-http";
import { json } from "@/server/http";

export const dynamic = "force-dynamic";

/** v4 (B134): an Admin raises a network's confirmation depth for the organisation (the database refuses a lower one). */
export const POST = (req: Request) => mutate(req, async (ctx, body, key) => {
  const r = await setOrgDepth(ctx, body as never, key);
  return json(r.status, { ...r.body, replayed: r.replayed });
});
