import { mutate } from "@/server/control-http";
import { json } from "@/server/http";
import { AccessDenied } from "@/server/tenant";
import { createWebhook, removeWebhook } from "@/server/webhooks";

export const dynamic = "force-dynamic";
const ACTIONS = { create: createWebhook, remove: removeWebhook };

/** v4 M5: add or remove a webhook endpoint (an Admin with every entity). The answer to create shows the signing secret once. */
export const POST = (req: Request, { params }: { params: Promise<{ action: string }> }) => mutate(req, async (ctx, body, key) => {
  const { action } = await params;
  if (!Object.hasOwn(ACTIONS, action)) throw new AccessDenied(404, "Not found.");
  const r = await ACTIONS[action as keyof typeof ACTIONS](ctx, body, key);
  return json(r.status, { ...r.body, replayed: r.replayed });
});
