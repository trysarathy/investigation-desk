import { grantAuditorMonths } from "@/server/org-admin";
import { mutate } from "@/server/control-http";
import { json } from "@/server/http";

export const dynamic = "force-dynamic";

/** Give an existing Auditor access to more months (an Admin with access to every entity; drizzle/0115). */
export const POST = (req: Request) => mutate(req, async (ctx, body, key) => {
  const r = await grantAuditorMonths(ctx, body as Parameters<typeof grantAuditorMonths>[1], key);
  return json(r.status, { ...r.body, replayed: r.replayed });
});
