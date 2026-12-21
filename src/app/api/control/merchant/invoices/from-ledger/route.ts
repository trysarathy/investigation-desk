import { z } from "zod";
import { mutate } from "@/server/control-http";
import { json } from "@/server/http";
import { addLedgerInvoices } from "@/server/ledger-matching";

export const dynamic = "force-dynamic";
const Body = z.object({ entityId: z.string().min(1).max(64) }).strict();

/** Payment Operations or Finance adds the open invoices read from the accounting system to matching (ledger-matching.ts). Writes nothing to that system. */
export const POST = (req: Request) => mutate(req, async (ctx, body, key) => {
  const r = await addLedgerInvoices(ctx, Body.parse(body).entityId, key);
  return json(r.status, { ...r.body, replayed: r.replayed });
});
