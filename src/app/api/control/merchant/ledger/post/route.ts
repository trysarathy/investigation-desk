import { mutate } from "@/server/control-http";
import { json } from "@/server/http";
import { PostInput, postJournalToXero } from "@/server/ledger-posting";

export const dynamic = "force-dynamic";

/**
 * feat/xero-part2: post one approved journal proposal to the connected Xero organisation (Finance), also the posting
 * log's Retry. Posted: 201 now, 200 when it was already posted (nothing sent again), with the posting log row.
 * Refused, failed or partly posted: 409 with the reason in plain English (`error.message`), also kept in the posting log.
 * Posting off on this server (CLEARLINE_XERO_POSTING not "1", the default): 403 POSTING_DISABLED; nothing is read or sent.
 */
export const POST = (req: Request) => mutate(req, async (ctx, body) => {
  const r = await postJournalToXero(ctx, PostInput.parse(body));
  if (r.status === "posted") return json(r.replayed ? 200 : 201, r);
  return json(409, { error: { code: r.errorCode ?? "NOT_POSTED", message: `${r.error ?? "Not posted."} (Kept in the posting log.)` }, posting: r });
});
