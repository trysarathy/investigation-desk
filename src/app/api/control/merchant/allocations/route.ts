import { z } from "zod";
import { ProposeInput, proposeAllocations } from "@/server/allocations";
import { mutate } from "@/server/control-http";
import { json } from "@/server/http";

export const dynamic = "force-dynamic";

const Body = ProposeInput.extend({ entityId: z.string().min(1).max(100) }).strict();

/** B3: Payment Operations or Finance propose how one payment splits across invoices; another person confirms each part. */
export const POST = (req: Request) => mutate(req, async (ctx, body, key) => {
  const { entityId, ...input } = Body.parse(body);
  const r = await proposeAllocations(ctx, entityId, input, key);
  return json(r.status, { ...r.body, replayed: r.replayed });
});
