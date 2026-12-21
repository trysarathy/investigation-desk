import { createApiKey, revokeApiKey, rotateApiKey } from "@/server/api-keys";
import { mutate } from "@/server/control-http";
import { json } from "@/server/http";
import { AccessDenied } from "@/server/tenant";

export const dynamic = "force-dynamic";
const ACTIONS = { create: createApiKey, rotate: rotateApiKey, revoke: revokeApiKey };

/** v4 M5: create, rotate or revoke an API key (an Admin with every entity). The answer to create and rotate shows the key once. */
export const POST = (req: Request, { params }: { params: Promise<{ action: string }> }) => mutate(req, async (ctx, body, key) => {
  const { action } = await params;
  if (!Object.hasOwn(ACTIONS, action)) throw new AccessDenied(404, "Not found.");
  const r = await ACTIONS[action as keyof typeof ACTIONS](ctx, body, key);
  return json(r.status, { ...r.body, replayed: r.replayed });
});
