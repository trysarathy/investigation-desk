import { z } from "zod";
import { mutate } from "@/server/control-http";
import { json } from "@/server/http";
import { runLedgerReversal } from "@/server/ledger-reversal";

export const dynamic = "force-dynamic";

/**
 * v4 M6 (B115): "Retry reversal" for an approved reversal that did not finish. Sends only the records not taken back
 * yet, with the same keys. 200 when the posting is reversed; 409 with the reason in plain English otherwise.
 */
export const POST = (req: Request) => mutate(req, async (ctx, body) => {
  const { postingId } = z.object({ postingId: z.string().uuid() }).strict().parse(body);
  const r = await runLedgerReversal(ctx, postingId);
  if (r.reversalError) return json(409, { error: r.reversalError, posting: r });
  return json(200, r);
});
