"use client";
/**
 * WOW 1 (master prompt v3 §3, screen 1): "First close" on one screen — wallets, invoices, period, Run — with live
 * progress taken from real run events. The demo company runs end to end; "Run on my data" reads the pasted wallets
 * for the month (read-only) and then sends the person to confirm the invoices' columns before anything is matched.
 */
import { useMemo, useState } from "react";
import { parseWallets } from "@/lib/clearline/onboarding/wallets";
import { firstCloseEventText, type FirstCloseEvent, type FirstCloseSummary } from "@/lib/clearline/onboarding/first-close-events";
import { ownWalletEventText, type OwnWalletEvent, type OwnWalletSummary } from "@/lib/clearline/onboarding/own-wallets-events";
import { checkInvoicesCsv, type InvoicesCsvCheck } from "@/lib/clearline/onboarding/invoices-csv";
import { CUT_OFF_MESSAGE, readBringInStream } from "@/lib/clearline/bring-in-progress";
import { Btn, LinkBtn, Notice, Panel, ui } from "../ui";

/** Last calendar month as YYYY-MM, from the browser's clock (the person's own month). */
function lastMonth(d = new Date()): string {
  const m = new Date(d.getFullYear(), d.getMonth() - 1, 1);
  return `${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, "0")}`;
}

type Run = { demo: boolean; lines: string[]; summary?: FirstCloseSummary; own?: OwnWalletSummary; error?: string; running: boolean };

export default function FirstClose() {
  const [walletText, setWalletText] = useState("");
  const [invoiceFile, setInvoiceFile] = useState<{ name: string; check: InvoicesCsvCheck } | null>(null);
  const [period, setPeriod] = useState(lastMonth);
  const [run, setRun] = useState<Run | null>(null);
  const parsed = useMemo(() => parseWallets(walletText), [walletText]);

  async function runDemo() {
    setRun({ demo: true, lines: [], running: true });
    try {
      const res = await fetch("/api/clearline/first-close/demo", { headers: { accept: "application/x-ndjson" } });
      if (!res.ok || !res.body) { setRun({ demo: true, lines: [], running: false, error: `The demo could not start (HTTP ${res.status}). Try again in a moment.` }); return; }
      const end = await readBringInStream(res.body, (p) => setRun((r) => ({ ...(r ?? { demo: true, lines: [], running: true }), lines: [...(r?.lines ?? []), firstCloseEventText(p as FirstCloseEvent)] })));
      const summary = (end?.body?.summary ?? undefined) as FirstCloseSummary | undefined;
      if (!end || end.status !== 200 || !summary) { setRun((r) => ({ demo: true, lines: r?.lines ?? [], running: false, error: end ? "The demo run failed on the server. Nothing is shown as done." : CUT_OFF_MESSAGE })); return; }
      setRun((r) => ({ demo: true, lines: [...(r?.lines ?? []), firstCloseEventText({ stage: "done", summary })], summary, running: false }));
    } catch {
      setRun((r) => ({ demo: true, lines: r?.lines ?? [], running: false, error: CUT_OFF_MESSAGE }));
    }
  }

  async function runOwn() {
    setRun({ demo: false, lines: [], running: true });
    const fail = (error: string) => setRun((r) => ({ demo: false, lines: r?.lines ?? [], running: false, error }));
    try {
      const res = await fetch("/api/clearline/first-close/own", {
        method: "POST", headers: { "content-type": "application/json", accept: "application/x-ndjson" }, body: JSON.stringify({ wallets: walletText, period }),
      });
      if (!res.ok || !res.body) {
        const msg = await res.json().then((b: { error?: { message?: string } }) => b.error?.message).catch(() => undefined);
        fail(msg ?? `Your wallets could not be read (HTTP ${res.status}). Try again in a moment.`); return;
      }
      const end = await readBringInStream(res.body, (p) => setRun((r) => ({ ...(r ?? { demo: false, lines: [], running: true }), lines: [...(r?.lines ?? []), ownWalletEventText(p as OwnWalletEvent)] })));
      const own = (end?.body?.summary ?? undefined) as OwnWalletSummary | undefined;
      if (!end || end.status !== 200 || !own) { fail(end ? "Reading your wallets failed on the server. Nothing is shown as read." : CUT_OFF_MESSAGE); return; }
      setRun((r) => ({ demo: false, lines: [...(r?.lines ?? []), ownWalletEventText({ stage: "wallets_read", summary: own })], own, running: false }));
    } catch {
      fail(CUT_OFF_MESSAGE);
    }
  }

  return (
    <>
      <div className={ui.pageHead}>
        <div>
          <p className={ui.eyebrow}>First close</p>
          <h1>What do you want to close?</h1>
        </div>
      </div>

      <Panel title="1. Your wallets" id="fc-wallets">
        <label htmlFor="fc-wallet-input">Paste one or more receiving addresses (Ethereum 0x… or Tron T…), one per line.</label>
        <textarea id="fc-wallet-input" rows={4} value={walletText} onChange={(e) => setWalletText(e.target.value)}
          spellCheck={false} style={{ width: "100%", maxWidth: "100%", boxSizing: "border-box", fontFamily: "var(--cl-font-mono)", marginTop: 8 }} />
        <ul aria-live="polite" style={{ listStyle: "none", padding: 0, margin: "8px 0 0" }}>
          {parsed.wallets.map((w) => <li key={w.address}><span style={{ fontFamily: "var(--cl-font-mono)", overflowWrap: "anywhere" }}>{w.input}</span> — {w.summary}</li>)}
          {parsed.problems.map((p) => <li key={p.input} role="alert"><strong>Check this:</strong> <span style={{ overflowWrap: "anywhere" }}>{p.input}</span> — {p.message}</li>)}
          {parsed.duplicates > 0 && <li>{parsed.duplicates} duplicate {parsed.duplicates === 1 ? "address" : "addresses"} counted once.</li>}
        </ul>
        <p style={{ marginTop: 8 }}>Read-only: Clearline only reads these addresses. It never holds keys or sends anything.</p>
      </Panel>

      <Panel title="2. Your invoices" id="fc-invoices">
        <p>Connect Xero, or drop an invoices CSV.</p>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
          <LinkBtn href="/clearline/connect">Connect Xero</LinkBtn>
          <label htmlFor="fc-invoice-file">Invoices CSV</label>
          <input id="fc-invoice-file" type="file" accept=".csv,text/csv" onChange={async (e) => { const f = e.target.files?.[0]; setInvoiceFile(f ? { name: f.name, check: checkInvoicesCsv(new Uint8Array(await f.arrayBuffer())) } : null); }} />
        </div>
        {invoiceFile && (
          <div aria-live="polite">
            <p role={invoiceFile.check.ok ? undefined : "alert"}><strong>{invoiceFile.name}:</strong> {invoiceFile.check.message}</p>
            {invoiceFile.check.columns.length > 0 && (
              <ul>{invoiceFile.check.columns.map((c) => <li key={c.field}>{c.label} ← “{c.header}”</li>)}</ul>
            )}
          </div>
        )}
      </Panel>

      <Panel title="3. Period" id="fc-period">
        <label htmlFor="fc-period-input">Month to close</label>{" "}
        <input id="fc-period-input" type="month" value={period} onChange={(e) => setPeriod(e.target.value)} />
      </Panel>

      <Panel title="Run" id="fc-run">
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          <Btn kind="primary" onClick={runOwn} disabled={run?.running || parsed.wallets.length === 0} aria-describedby="fc-own-note">{run?.running && !run.demo ? "Reading your wallets…" : "Run on my data"}</Btn>
          <Btn onClick={runDemo} disabled={run?.running}>{run?.running ? "Running the demo…" : "No data yet? Run the demo company"}</Btn>
        </div>
        <p id="fc-own-note">
          {parsed.wallets.length ? `${parsed.wallets.length} ${parsed.wallets.length === 1 ? "wallet" : "wallets"} ready. ` : "Paste a wallet to run on your own data. "}
          Clearline reads your wallets for {period} (UTC), then you confirm your invoice columns once and it matches. The demo company runs the same engine on a fictional month.
        </p>
        {run && (
          <>
            {run.demo && <Notice info><strong>Sample data:</strong> fictional company, invoices and payments. Not a customer.</Notice>}
            <ol aria-live="polite" aria-busy={run.running}>{run.lines.map((l, i) => <li key={i}>{l}</li>)}</ol>
            {run.error && <Notice>{run.error}</Notice>}
            {run.own && (
              <p>Next: <LinkBtn href="/control/merchant/uploads">Confirm your invoices</LinkBtn> — Clearline matches these transfers to them once the columns are confirmed. Nothing has been saved yet.</p>
            )}
            {run.summary && <p>Matched in {(run.summary.elapsedMs / 1000).toFixed(1)} s on the server (engine time, fictional month).</p>}
          </>
        )}
      </Panel>
    </>
  );
}
