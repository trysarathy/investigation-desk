/**
 * B-14: the upload page reads "Bring into reconciliation" as a stream of progress lines and one final answer; a stream
 * cut off before the answer is reported as such (never as success, never as an endless wait).
 */
import { describe, expect, it } from "vitest";
import { CUT_OFF_MESSAGE, bringInProgressText, readBringInStream } from "@/lib/clearline/bring-in-progress";

const streamOf = (...parts: string[]) => new ReadableStream<Uint8Array>({
  start(c) { for (const p of parts) c.enqueue(new TextEncoder().encode(p)); c.close(); },
});

describe("bring-in progress stream", () => {
  it("reads progress lines (split anywhere) and the final answer", async () => {
    const seen: unknown[] = [];
    const end = await readBringInStream(streamOf('{"progress":{"stage":"reading"}}\n{"progress":{"stage":"wri', 'ting","written":1000,"total":2500,"chunk":1,"chunks":3}}\n',
      '{"done":{"status":409,"body":{"error":{"code":"WORKSPACE_LIMIT_REACHED","message":"m"}}}}\n'), (p) => seen.push(p));
    expect(seen).toEqual([{ stage: "reading" }, { stage: "writing", written: 1000, total: 2500, chunk: 1, chunks: 3 }]);
    expect(end).toEqual({ status: 409, body: { error: { code: "WORKSPACE_LIMIT_REACHED", message: "m" } } });
  });

  it("a stream that ends without an answer is null (the page then says the connection ended)", async () => {
    expect(await readBringInStream(streamOf('{"progress":{"stage":"checking"}}\n{"progress":{"sta'), () => {})).toBeNull();
    expect(CUT_OFF_MESSAGE).toMatch(/^The connection to the server ended before it answered\. Nothing is shown as done/);
  });

  it("says each step in plain words, with thousands separators", () => {
    expect(bringInProgressText({ stage: "writing", written: 12000, total: 13179, chunk: 12, chunks: 14 }))
      .toBe("Writing rows: 12,000 of 13,179 (part 12 of 14, up to 1,000 rows each). Nothing is saved until every part is written.");
    expect(bringInProgressText({ stage: "reading" })).toMatch(/^Reading the file/);
    expect(bringInProgressText(null)).toBe("Working…");
  });
});
