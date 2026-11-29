import { json } from "@/server/http";
import { publishedKeyList } from "@/server/integrity/verify-service";

export const dynamic = "force-dynamic";

/** ledger-grade: the Clearline public key(s) packs are checked against (PEM, SPKI), with their key ids. Public. */
export function GET(req: Request): Response {
  const keys = publishedKeyList();
  if (new URL(req.url).searchParams.get("format") === "json") return json(200, { keys });
  if (!keys.length) return json(404, { error: { code: "NO_KEY", message: "This deployment has no signing key configured: its packs are UNSIGNED." } });
  return new Response(keys[0].pem, { status: 200, headers: { "Content-Type": "application/x-pem-file", "Content-Disposition": `attachment; filename="clearline-pack-public-key.pem"`, "X-Clearline-Key-Id": keys[0].keyId, "Cache-Control": "no-store" } });
}
