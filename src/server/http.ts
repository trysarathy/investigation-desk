import "server-only";
import { NextResponse } from "next/server";
import { AccessDenied } from "./tenant";
import { RequestRefused } from "./errors";
import { ZodError } from "zod";
import { log } from "./ops/log";
import { workspaceRefusal } from "./self-serve/workspace";

/**
 * CSRF defence for every state-changing request to /api/auth and /api/control: the Origin header must be exactly the
 * pilot's origin (CLEARLINE_ORIGIN). Session cookies are also SameSite=Strict. Requests without an Origin are refused
 * (browsers send Origin on every cross-origin and same-origin POST/PUT/PATCH/DELETE).
 */
export function sameOriginOrNull(req: Request): Response | null {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return null;
  const expected = process.env.CLEARLINE_ORIGIN;
  const origin = req.headers.get("origin");
  if (!expected || origin !== expected) return json(403, { error: { code: "CSRF_ORIGIN", message: "Cross-origin request refused." } });
  return null;
}

export function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

/** Maps refusals to HTTP without leaking internals; unexpected errors are logged server-side without request data. */
export function errorResponse(e: unknown): Response {
  if (e instanceof AccessDenied) return json(e.status, { error: { code: e.status === 401 ? "UNAUTHENTICATED" : e.status === 403 ? "FORBIDDEN" : "NOT_FOUND", message: e.message } });
  if (e instanceof RequestRefused) return json(e.status, { error: { code: e.code, message: e.message, ...(e.choices ? { choices: e.choices } : {}) } });
  if (e instanceof ZodError) return json(400, { error: { code: "INVALID_REQUEST", message: "The request is not valid.", issues: e.issues.map((i) => ({ path: i.path.join("."), message: i.message })) } });
  // v1/self-serve: a self-serve workspace's limit, suspension or deletion (drizzle/0102), in plain words
  const w = workspaceRefusal(e);
  if (w) return json(w.status, { error: { code: w.code, message: w.message } });
  const cause = (e as { cause?: { code?: string; message?: string } }).cause;
  if (cause?.code === "23514" || cause?.code === "23505" || cause?.code === "23503" || cause?.code === "42501") return json(409, { error: { code: "REFUSED_BY_DATABASE", message: "The database refused this change." } });
  log.error("api_unexpected_error", e);
  return json(500, { error: { code: "INTERNAL", message: "Something went wrong. Nothing was changed." } });
}

/** B-14: the media type of a streamed answer: one JSON object per line. */
export const NDJSON = "application/x-ndjson";
export const wantsNdjson = (req: Request) => (req.headers.get("accept") ?? "").split(",").some((x) => x.trim().split(";")[0] === NDJSON);

/**
 * B-14: run `work` while streaming its progress, one JSON line per step ({"progress": …}), then exactly one final line:
 * {"done": {"status": <the HTTP status the plain request would have had>, "body": <its JSON body>}}. A refusal is mapped
 * exactly as errorResponse maps it (so a workspace limit reads the same plain message). Started after the request's
 * own checks (Origin, session, organisation, Idempotency-Key), which still answer with a normal status. A stream that
 * ends without a "done" line was cut off: the client says so instead of waiting.
 */
export function progressStream<P>(work: (progress: (p: P) => void) => Promise<Response>): Response {
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const line = (x: unknown) => { if (open) { try { controller.enqueue(enc.encode(`${JSON.stringify(x)}\n`)); } catch { open = false; } } };
      let res: Response;
      try { res = await work((p) => line({ progress: p })); } catch (e) { res = errorResponse(e); }
      line({ done: { status: res.status, body: await res.json().catch(() => null) } });
      if (open) controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { "Content-Type": `${NDJSON}; charset=utf-8`, "Cache-Control": "no-store", "X-Accel-Buffering": "no" } });
}
