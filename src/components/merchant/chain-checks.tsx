"use client";

import { useEffect, useRef, useState } from "react";
import { Result, send, useMutation } from "@/components/control/forms";
import s from "@/components/control/control.module.css";
import { Chip } from "./ui";

/**
 * feat/chain-live: the chain checks a live "Run reconciliation" queued (src/server/chain-checks.ts), followed live.
 * While checks are open the page asks the server every few seconds: a member who may reconcile asks it to do one short
 * worker pass (so checks run even before the minute's cron fires); anyone else only reads the progress. When the last
 * check finished and the matching re-ran, the page reloads so every payment shows its updated verdict.
 */

const API = "/api/control/merchant/chain-checks";
const POLL_MS = 3_000;

export interface Progress { entityId: string; checked: number; total: number; failed: number; inProgress: boolean; awaitingMatch: boolean; latest: { orderId: string; error: string | null }[] }

export function ChainCheckProgress({ entityId, initial, mayRun }: { entityId: string; initial: Progress; mayRun: boolean }) {
  const [p, setP] = useState(initial);
  const [problem, setProblem] = useState<string | null>(null);
  const wasOpen = useRef(initial.inProgress || initial.awaitingMatch);
  const open = p.inProgress || p.awaitingMatch;
  useEffect(() => {
    if (!open) return;
    let stop = false;
    const tick = async () => {
      try {
        const r = mayRun ? await send("POST", API, { entityId }) : await send("GET", `${API}?entityId=${encodeURIComponent(entityId)}`);
        if (stop) return;
        if (!r.ok) { setProblem("The server could not check progress just now; it will try again."); return; }
        setProblem(null);
        const next = (mayRun ? r.data?.progress : r.data) as Progress | undefined;
        if (next) setP(next);
        if (next && !next.inProgress && !next.awaitingMatch && wasOpen.current) window.location.reload();
      } catch { if (!stop) setProblem("The server could not be reached; it will try again."); }
    };
    const id = window.setInterval(() => { void tick(); }, POLL_MS);
    void tick();
    return () => { stop = true; window.clearInterval(id); };
  }, [open, entityId, mayRun]);
  if (p.total === 0) return null;
  return (
    <div role="status" aria-live="polite" data-testid={`chain-progress-${entityId}`}>
      {open
        ? <p className={s.small} style={{ margin: 0 }}><strong>Checking chain: {p.checked} of {p.total} payments checked</strong>{p.failed ? ` · ${p.failed} could not be checked` : ""}{p.inProgress ? "" : " · updating the matches…"}</p>
        : <p className={s.small} style={{ margin: 0 }}>Last chain check: {p.checked} of {p.total} payments checked{p.failed ? `, ${p.failed} could not be checked` : ""}.</p>}
      {p.latest.filter((x) => x.error).map((x) => <p key={x.orderId} className={s.small} style={{ margin: 0 }}><a href={`/control/merchant/payments/${encodeURIComponent(x.orderId)}`}>{x.orderId}</a>: {x.error}</p>)}
      {problem ? <p className={s.small} style={{ margin: 0 }}>{problem}</p> : null}
    </div>
  );
}

export interface PaymentCheck { status: "queued" | "running" | "done" | "failed"; attempts: number; maxAttempts: number; error: string | null; result: { findings: { words: string; network: string; amount?: string; symbol?: string }[] } | null }

/** The payment page's chain-check line: "Checking chain…" while open (and polling), the plain error when it failed, what it found. */
export function PaymentChainCheck({ orderId, entityId, initial, mayRun }: { orderId: string; entityId: string; initial: PaymentCheck | null; mayRun: boolean }) {
  const open = initial?.status === "queued" || initial?.status === "running";
  useEffect(() => {
    if (!open) return;
    const id = window.setInterval(() => {
      void (async () => {
        const r = mayRun ? await send("POST", API, { entityId }).catch(() => null) : null;
        const me = await send("GET", `${API}?orderId=${encodeURIComponent(orderId)}`).catch(() => null);
        const st = (me?.data?.check as PaymentCheck | null | undefined)?.status;
        const progress = (r?.data?.progress as Progress | undefined);
        if (st && st !== "queued" && st !== "running" && (!progress || !progress.awaitingMatch)) window.location.reload();
      })();
    }, POLL_MS);
    return () => window.clearInterval(id);
  }, [open, orderId, entityId, mayRun]);
  if (!initial) return null;
  return (
    <div data-testid="payment-chain-check">
      {open ? <p><Chip tone="info" testId="chain-checking">Checking chain…</Chip> {initial.attempts > 1 && initial.error ? <span className={s.small}>{initial.error}</span> : null}</p> : null}
      {initial.status === "failed" ? <p role="alert" className={s.small}><Chip tone="warn">Chain check failed</Chip> {initial.error}</p> : null}
      {initial.status === "done" && initial.result?.findings.length ? (
        <ul className={s.small} data-testid="chain-check-findings">
          {initial.result.findings.map((f, i) => <li key={i}>{f.words} ({f.network}{f.amount ? `, ${f.amount} ${f.symbol ?? ""}` : ""})</li>)}
        </ul>
      ) : null}
    </div>
  );
}

/** "Re-check chain": queue a chain check for this payment now; the page then shows "Checking chain…". */
export function RecheckChain({ orderId }: { orderId: string }) {
  const x = useMutation(`recheck:${orderId}`);
  return (
    <form onSubmit={(ev) => { ev.preventDefault(); void x.run("POST", `${API}/recheck`, { orderId }, (d) => (d?.queued ? "Chain re-check queued: this payment is being checked." : "This payment's chain check is already queued.")); }}>
      <button type="submit" className={`${s.button} ${s.buttonSecondary}`} disabled={x.busy} data-testid="recheck-chain">Re-check chain</button>
      <Result outcome={x.outcome} />
    </form>
  );
}
