"use client";

import { useState, type FormEvent } from "react";
import c from "@/components/control/control.module.css";
import v from "./verify.module.css";

type Check = { label: string; ok: boolean | null; detail?: string };
type Result = { kind: string; status: "verified" | "unsigned" | "unsupported" | "failed"; summary: string; checks: Check[]; organisation?: string; keyIds: string[] };

const STATUS_WORD: Record<Result["status"], string> = { verified: "Verified", unsigned: "UNSIGNED", unsupported: "Not fully checked", failed: "Failed" };

/**
 * ledger-grade: choose a pack (ZIP) or a proof (JSON), or paste a proof; the bytes go to POST /api/control/verify,
 * which checks them against the published Clearline key and answers with every check. Nothing is stored.
 */
export function VerifyForm() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  async function onSubmit(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    const f = new FormData(ev.currentTarget);
    const file = f.get("file");
    const pasted = String(f.get("paste") ?? "").trim();
    let body: BodyInit | null = null;
    if (file instanceof File && file.size > 0) body = file;
    else if (pasted) body = pasted;
    setError(null);
    setResult(null);
    if (!body) { setError("Choose a pack or proof file, or paste a proof."); return; }
    setBusy(true);
    try {
      const res = await fetch("/api/control/verify", { method: "POST", headers: { "content-type": "application/octet-stream" }, body });
      const data = (await res.json().catch(() => null)) as (Result & { error?: { message?: string } }) | null;
      if (!res.ok || !data || !data.status) setError(data?.error?.message ?? "The file could not be checked.");
      else setResult(data);
    } catch { setError("The file could not be checked."); }
    setBusy(false);
  }
  return (
    <>
      <form className={v.form} onSubmit={onSubmit} aria-describedby="verify-help">
        <div className={c.field}>
          <label className={c.label} htmlFor="verify-file">Pack or proof file</label>
          <input className={c.input} id="verify-file" name="file" type="file" accept=".zip,.json,application/zip,application/json" />
        </div>
        <div className={c.field}>
          <label className={c.label} htmlFor="verify-paste">Or paste a proof (JSON)</label>
          <textarea className={`${c.textarea} ${v.paste}`} id="verify-paste" name="paste" spellCheck={false} />
        </div>
        <p id="verify-help" className={c.small}>The file is checked on the Clearline server against the published public key below and is not stored.</p>
        <div><button className={c.button} type="submit" disabled={busy}>{busy ? "Checking…" : "Check"}</button></div>
        <p role="alert" className={`${c.result} ${c.resultError}`}>{error ?? ""}</p>
      </form>
      <div aria-live="polite" data-testid="verify-result">
        {result ? (
          <section aria-labelledby="verify-result-h">
            <h2 id="verify-result-h">Result</h2>
            <p><span className={`${v.status} ${v[result.status]}`} data-status={result.status}>{STATUS_WORD[result.status]}</span></p>
            <p>{result.summary}</p>
            {result.organisation ? <p className={c.small}>Organisation id <span className={v.code}>{result.organisation}</span>{result.keyIds.length ? <> · signed with <span className={v.code}>{result.keyIds.join(", ")}</span></> : null}</p> : null}
            <ul className={v.checks}>
              {result.checks.map((x, i) => (
                <li key={i} className={v.check}>
                  <span className={x.ok === true ? v.pass : x.ok === false ? v.fail : v.skip}>{x.ok === true ? "Pass" : x.ok === false ? "Fail" : "Not checked"}</span>
                  <span><strong>{x.label}</strong>{x.detail ? <>: {x.detail}</> : null}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </>
  );
}
