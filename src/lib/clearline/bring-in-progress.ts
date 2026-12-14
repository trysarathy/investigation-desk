/**
 * B-14: "Bring into reconciliation" streams its progress (src/server/http.ts progressStream): one JSON object per line,
 * {"progress": …} while the rows are written in chunks, then one {"done": {"status", "body"}} with the answer. Pure
 * helpers shared by the upload page and the tests (no I/O, no React).
 */

/** A row or chunk count from the stream, written for people ("13,179"). */
const count = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0).toLocaleString("en-GB");

/** What the person waiting reads for one progress step (the server's own step; never a guess about time). */
export function bringInProgressText(p: Record<string, unknown> | null | undefined): string {
  switch (p?.stage) {
    case "reading": return "Reading the file again and checking it still matches what was confirmed…";
    case "checking": return "Checking each row against what is already in reconciliation…";
    case "writing": return `Writing rows: ${count(p.written)} of ${count(p.total)} (part ${count(p.chunk)} of ${count(p.chunks)}, up to 1,000 rows each). Nothing is saved until every part is written.`;
    case "row_by_row": return "Some rows could not be written in bulk; checking them one at a time. This takes longer.";
    case "recording": return "All rows written; recording what each row became…";
    default: return "Working…";
  }
}

export type StreamEnd = { status: number; body: Record<string, unknown> | null } | null;

/**
 * Read a progress stream to its end: `onProgress` for each progress line, and the final answer, or null when the
 * stream ended without one (the connection was cut: the caller must say so rather than wait or claim success).
 */
export async function readBringInStream(body: ReadableStream<Uint8Array>, onProgress: (p: Record<string, unknown>) => void): Promise<StreamEnd> {
  const reader = body.getReader();
  const dec = new TextDecoder();
  let buf = "", end: StreamEnd = null;
  const take = (line: string) => {
    if (!line.trim()) return;
    let x: { progress?: Record<string, unknown>; done?: { status?: unknown; body?: unknown } };
    try { x = JSON.parse(line); } catch { return; }
    if (x.progress) onProgress(x.progress);
    if (x.done && typeof x.done.status === "number") end = { status: x.done.status, body: (x.done.body ?? null) as Record<string, unknown> | null };
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n")) >= 0) { take(buf.slice(0, i)); buf = buf.slice(i + 1); }
  }
  take(buf + dec.decode());
  return end;
}

/** Said when the stream ended without an answer (a dropped connection or a server time limit). */
export const CUT_OFF_MESSAGE = "The connection to the server ended before it answered. Nothing is shown as done: reload this page to see whether the rows were brought in, and try again if they were not.";
