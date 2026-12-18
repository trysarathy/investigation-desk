import { revokeAuditorGrant } from "@/server/org-admin";
import { mutate } from "@/server/control-http";
import { json } from "@/server/http";

export const dynamic = "force-dynamic";

/** End an Auditor's access now (an Admin with access to every entity; drizzle/0113). */
export const POST = (req: Request, { params }: { params: Promise<{ grantId: string }> }) => mutate(req, async (ctx, _body, key) => {
  const r = await revokeAuditorGrant(ctx, (await params).grantId, key);
  return json(r.status, { ...r.body, replayed: r.replayed });
});
