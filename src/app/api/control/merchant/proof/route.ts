import { paymentProof } from "@/server/integrity/disclosure";
import { read } from "@/server/control-http";
import { json } from "@/server/http";

export const dynamic = "force-dynamic";

/**
 * ledger-grade part 5: ?order=<orderId> → a shareable proof of that one payment and its match (a JSON file: the record,
 * a fresh per-record salt, the salted commitment, its inclusion proof and the signed daily root). Verifiable on /verify
 * and offline (scripts/verify-pack.mjs). Finance, an Approver or an Admin; audited. Hash-based selective disclosure,
 * not a zero-knowledge proof (docs/SELECTIVE_DISCLOSURE.md).
 */
export const GET = (req: Request) => read(req, async (ctx) => {
  const order = new URL(req.url).searchParams.get("order");
  if (!order) return json(400, { error: { code: "INVALID_SCOPE", message: "Give order." } });
  const r = await paymentProof(ctx, order);
  return new Response(JSON.stringify(r.proof, null, 2) + "\n", {
    status: 200,
    headers: { "Content-Type": "application/json; charset=utf-8", "Content-Disposition": `attachment; filename="${r.fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
});
