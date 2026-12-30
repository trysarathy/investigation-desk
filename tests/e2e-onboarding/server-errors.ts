import { readFile } from "node:fs/promises";
import { ONBOARDING_E2E } from "./env";

/*
 * B272: the onboarding suite's server writes every error it catches (src/instrumentation.ts → src/server/ops/log.ts →
 * the file tracker, already scrubbed of personal data) to ONBOARDING_E2E.serverErrorFile, one JSON line each. A spec
 * takes a mark before a test and reads only the lines written after it.
 */
async function lines(): Promise<string[]> {
  try { return (await readFile(ONBOARDING_E2E.serverErrorFile, "utf8")).split("\n").filter(Boolean); } catch { return []; }
}

/** How many error lines the server has written so far. */
export async function serverErrorMark(): Promise<number> { return (await lines()).length; }

/** The errors written since the mark, each as "route · type: message · top frames", short enough to read in a test report. */
export async function serverErrorsSince(mark: number): Promise<string[]> {
  await new Promise((r) => setTimeout(r, 300)); // the tracker appends after the response; give it a moment
  return (await lines()).slice(mark).map((l) => {
    try {
      const e = JSON.parse(l) as { extra?: { route?: string }; exception?: { values?: { type?: string; value?: string; stacktrace?: { frames?: { filename?: string; function?: string; lineno?: number }[] } }[] } };
      const x = e.exception?.values?.[0];
      const frames = (x?.stacktrace?.frames ?? []).slice(0, 3).map((f) => `${f.function ?? "?"} ${f.filename ?? ""}:${f.lineno ?? ""}`).join(" < ");
      return `${e.extra?.route ?? "unknown route"} · ${x?.type ?? "Error"}: ${x?.value ?? ""} · ${frames}`;
    } catch { return l.slice(0, 300); }
  });
}
