/** v4 M3b: one comment on several exceptions, sent one at a time and stopped at the first refusal. No I/O of its own. */
export interface SendResult { done: string[]; left: string[]; failed: { id: string; message: string } | null }

/** `post` answers null when the server stored it, or the reason it refused. A thrown error is an unreachable server. */
export async function sendInOrder(ids: readonly string[], post: (id: string) => Promise<string | null>): Promise<SendResult> {
  const done: string[] = [];
  for (const [i, id] of ids.entries()) {
    let refused: string | null;
    try { refused = await post(id); } catch { refused = "The server could not be reached. Check this one before trying again."; }
    if (refused !== null) return { done, left: ids.slice(i), failed: { id, message: refused } };
    done.push(id);
  }
  return { done, left: [], failed: null };
}

export function bulkCommentText(r: SendResult): string {
  const n = r.done.length, total = n + r.left.length;
  return r.failed ? `Stopped at ${r.failed.id}: ${r.failed.message} ${n} of ${total} commented. The rest are still selected.`
    : `Saved: your comment is on ${n} exception${n === 1 ? "" : "s"}.`;
}
