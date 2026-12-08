import { setProviderCredentials } from "@/server/provider-api";
import { mutate } from "@/server/control-http";
import { json } from "@/server/http";

export const dynamic = "force-dynamic";

/** feat/bvnk: replace a named connector's credentials (Admin; stored encrypted, never returned). Body: the credentials. */
export const POST = (req: Request, { params }: { params: Promise<{ id: string }> }) => mutate(req, async (ctx, body, key) => {
  const r = await setProviderCredentials(ctx, (await params).id, body, key);
  return json(r.status, { ...r.body, replayed: r.replayed });
});
