import { json } from "@/server/http";
import { MAX_VERIFY_BYTES, verifyUpload } from "@/server/integrity/verify-service";

export const dynamic = "force-dynamic";

/**
 * ledger-grade: POST the bytes of a Clearline pack (ZIP) or record proof (JSON) → the verification result. Public: no
 * session, no organisation, nothing stored or logged; the answer depends only on the file and the published key.
 */
export async function POST(req: Request): Promise<Response> {
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > MAX_VERIFY_BYTES) return json(413, { error: { code: "TOO_LARGE", message: "The file is larger than 25 MB." } });
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.length > MAX_VERIFY_BYTES) return json(413, { error: { code: "TOO_LARGE", message: "The file is larger than 25 MB." } });
  if (bytes.length === 0) return json(400, { error: { code: "EMPTY", message: "Choose a pack (ZIP) or a proof (JSON) to check." } });
  return json(200, verifyUpload(bytes));
}
