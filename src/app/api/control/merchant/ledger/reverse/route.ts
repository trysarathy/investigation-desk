import { mutate } from "@/server/control-http";
import { json } from "@/server/http";
import { ReversalInput, requestLedgerReversal } from "@/server/ledger-reversal";

export const dynamic = "force-dynamic";

/**
 * v4 M6 (B115): Finance asks for one posted journal to be taken back out of Xero, with a reason. 201 with the request;
 * nothing is sent to Xero until a different Approver approves it on Approvals. Posting off: 403 POSTING_DISABLED.
 */
export const POST = (req: Request) => mutate(req, async (ctx, body, key) => {
  const r = await requestLedgerReversal(ctx, ReversalInput.parse(body), key);
  return json(r.status, { ...r.body, replayed: r.replayed });
});
