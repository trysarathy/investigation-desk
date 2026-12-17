/**
 * WOW 1 demo-company escape hatch (master prompt v3 §3): runs the labelled, fictional synthetic month through the
 * matching engine and streams the real progress events (src/lib/clearline/onboarding/first-close.ts) as NDJSON, in the
 * same {"progress"} … {"done"} shape the upload page already reads (readBringInStream). Reads no customer data, writes
 * nothing, calls no network. Gated by the middleware exactly like the /clearline pages.
 */
import { performance } from "node:perf_hooks";
import { firstCloseRun, type FirstCloseEvent } from "@/lib/clearline/onboarding/first-close";
import { SYNTHETIC_LABEL, monthWorld, toReconcileInputs } from "@/lib/clearline/synthetic";
import { json, progressStream } from "@/server/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(): Promise<Response> {
  return progressStream<FirstCloseEvent>(async (progress) => {
    const inputs = toReconcileInputs(monthWorld());
    let last: FirstCloseEvent | undefined;
    for (const e of firstCloseRun(inputs, () => performance.now())) {
      last = e;
      if (e.stage !== "done") progress(e);
      // let each line flush before the next entity is matched
      await new Promise((r) => setImmediate(r));
    }
    return json(200, { label: SYNTHETIC_LABEL, demo: true, summary: last?.stage === "done" ? last.summary : null });
  });
}
