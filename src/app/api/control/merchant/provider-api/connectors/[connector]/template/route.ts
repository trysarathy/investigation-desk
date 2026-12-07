import { saveConnectorTemplate } from "@/server/provider-api";
import { mutate } from "@/server/control-http";
import { json } from "@/server/http";

export const dynamic = "force-dynamic";

/** feat/bvnk: save a connector's starting mapping template (Finance or Payment Operations). Body: {}. */
export const POST = (req: Request, { params }: { params: Promise<{ connector: string }> }) => mutate(req, async (ctx, _body, key) => {
  const r = await saveConnectorTemplate(ctx, (await params).connector, key);
  return json(r.status, { template: r.body, replayed: r.replayed });
});
