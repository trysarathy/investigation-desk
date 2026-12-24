"use client";

import Link from "next/link";
import { useMemo, useRef, useState, type FormEvent } from "react";
import { DataTable, HashLink, Mono, SkeletonRows, type Column } from "@/components/ui";
import { detectWallet, isSolanaAddress } from "@/lib/clearline/onboarding/wallets";
import { TRY_DAYS, TRY_NO_SOLANA, chainName, tryPlaceholder, tryWalletCsv, type TryTransfer, type TryWalletResult } from "@/lib/clearline/onboarding/try-wallet";
import { ChainBadge, TokenBadge } from "./chain-token";
import s from "@/components/control/control.module.css";
import x from "@/components/control/screens.module.css";
import o from "./overview.module.css";
import w from "./try-wallet.module.css";

const n = (v: number) => v.toLocaleString("en-US");
const some = (v: number, one: string, many = `${one}s`) => `${n(v)} ${v === 1 ? one : many}`;
/** 1234567.89 → 1,234,567.89, on the text (never through a float). */
const grouped = (v: string) => { const [i, f] = v.split("."); return `${i.replace(/\B(?=(\d{3})+$)/g, ",")}${f ? `.${f}` : ""}`; };
const when = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 16)}`;
const period = (d: number) => (d === 1 ? "24 hours" : `${d} days`);
const FAILED = "The read did not finish, so nothing is shown. Check your connection and try again.";

const COLUMNS: Column<TryTransfer>[] = [
  { id: "time", header: "Time (UTC)", rowHeader: true, hideable: false, cell: (t) => <Mono>{when(t.time)}</Mono>, sortValue: (t) => t.time, filterValue: (t) => when(t.time) },
  { id: "chain", header: "Chain", cell: (t) => <ChainBadge network={t.network} />, sortValue: (t) => chainName(t.network) },
  { id: "tx", header: "Transaction", hideable: false, cell: (t) => <HashLink value={t.txHash} network={t.network} />, sortValue: (t) => t.txHash },
  { id: "from", header: "From", cell: (t) => <HashLink value={t.from} network={t.network} kind="address" />, sortValue: (t) => t.from },
  { id: "token", header: "Token", cell: (t) => <TokenBadge symbol={t.symbol} />, sortValue: (t) => t.symbol },
  { id: "amount", header: "Amount", numeric: true, hideable: false, cell: (t) => <Mono>{grouped(t.amount)}</Mono>, sortValue: (t) => t.amount },
  { id: "block", header: "Block", numeric: true, defaultHidden: true, cell: (t) => <Mono>{grouped(t.block)}</Mono>, sortValue: (t) => t.block },
  { id: "status", header: "Status", cell: (t) => <span className={t.final ? o.stOk : o.stN}>{t.final ? "Final · ready to match" : `Not final · ${some(Number(t.confirmations), "confirmation")}`}</span>, sortValue: (t) => (t.final ? "Final ready to match" : "Not final") },
];

function save(r: TryWalletResult) {
  const url = URL.createObjectURL(new Blob([tryWalletCsv(r.transfers)], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url; a.download = `clearline-wallet-${r.address.slice(0, 8)}-${r.to.slice(0, 10)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

/** `solana`: this deployment reads Solana wallets (server/try-wallet.ts `solanaTryOn`), decided on the server. */
export function TryWallet({ solana = false }: { solana?: boolean }) {
  const [address, setAddress] = useState("");
  const [days, setDays] = useState<number>(7);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<TryWalletResult | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const found = useMemo(() => {
    const a = address.trim();
    if (!a) return null;
    return !solana && isSolanaAddress(a) ? { input: a, message: TRY_NO_SOLANA } : detectWallet(a, { solana });
  }, [address, solana]);
  const problem = found && "message" in found ? found.message : null;

  async function run(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!found || problem) { setResult(null); setError(problem ?? "Paste a wallet address first."); input.current?.focus(); return; }
    setBusy(true); setError(null); setResult(null);
    try {
      const res = await fetch("/api/control/merchant/wallets/try", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ address: address.trim(), days }) });
      const body = await res.json().catch(() => null);
      if (res.ok && body) setResult(body as TryWalletResult); else setError(body?.error?.message ?? FAILED);
    } catch { setError(FAILED); } finally { setBusy(false); }
  }

  return (
    <>
      <form className={w.form} onSubmit={run} noValidate>
        <div className={`${s.field} ${w.address}`}>
          <label className={s.label} htmlFor="try-address">Wallet address</label>
          <input ref={input} id="try-address" className={`${s.input} ${w.mono}`} value={address} onChange={(e) => { setAddress(e.target.value); setError(null); }} maxLength={200} autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder={tryPlaceholder(solana)} aria-describedby="try-hint" aria-invalid={!!problem} />
        </div>
        <div className={s.field}>
          <label className={s.label} htmlFor="try-days">Period</label>
          <select id="try-days" className={s.select} value={days} onChange={(e) => setDays(Number(e.target.value))}>{TRY_DAYS.map((d) => <option key={d} value={d}>{d === 1 ? "Last 24 hours" : `Last ${d} days`}</option>)}</select>
        </div>
        <button className={s.button} type="submit" disabled={busy}>{busy ? "Reading…" : "Read transfers"}</button>
        <p className={w.hint} id="try-hint">{problem ?? (found && "summary" in found ? found.summary : "A public address only. Clearline never asks for a private key or seed phrase and cannot move funds.")}</p>
      </form>
      {error ? <p role="alert" className={w.error} data-testid="try-error">{error}</p> : null}
      {busy ? <div aria-busy="true" role="status" aria-label="Reading the chain. This can take up to a minute."><p className={w.hint}>Reading the chain. This can take up to a minute.</p><SkeletonRows rows={6} columns={6} /></div> : null}
      {result ? <Result r={result} /> : null}
    </>
  );
}

function Result({ r }: { r: TryWalletResult }) {
  const failed = r.networks.filter((k) => !k.ok), read = r.networks.filter((k) => k.ok);
  return (
    <section aria-labelledby="try-h" data-testid="try-result">
      <div className={w.head}>
        <div role="status"><h2 className={w.h2} id="try-h">{read.length ? `${some(r.total, "transfer")} received in ${period(r.days)}` : "Nothing could be read"}</h2></div>
        <span className={o.stOk}>Real chain data</span>
        {r.transfers.length ? <button type="button" className={x.linkButton} onClick={() => save(r)}>Export CSV</button> : null}
      </div>
      {r.totals.length ? (
        <ul className={w.totals} aria-label="Received, by token and chain">
          {r.totals.map((t) => <li key={`${t.network}-${t.symbol}`}><span className={w.k}>{t.symbol} on {chainName(t.network)}</span><Mono className={w.v}>{grouped(t.amount)}</Mono><span className={w.k}>{some(t.transfers, "transfer")}</span></li>)}
        </ul>
      ) : null}
      {failed.map((k) => <p key={k.network} className={w.warn}>{k.message}</p>)}
      <ul className={w.notes}>
        {r.notFinal ? <li>{some(r.notFinal, "transfer")} not final yet. Clearline matches a payment only once it is final.</li> : null}
        {r.lookalikes ? <li>{some(r.lookalikes, "transfer")} of another token left out: the contract is not the issuer’s USDC or USDT contract.</li> : null}
        {r.unresolved ? <li>{some(r.unresolved, "transaction")} could not be confirmed in this read and left out.</li> : null}
        {r.total > r.transfers.length ? <li>The table and the CSV hold the newest {n(r.transfers.length)}. The totals cover all {n(r.total)}.</li> : null}
        {r.notRead.length ? <li>Not read here yet for this address: {r.notRead.join(", ")}.</li> : null}
      </ul>
      {r.transfers.length ? (
        <>
          <DataTable rows={r.transfers} columns={COLUMNS} rowKey={(t) => `${t.network}|${t.txHash}|${t.logIndex}`} rowTestId={() => "try-row"} label="Transfers received" filterLabel="Search transfers" pageSize={50} virtualizeAbove={Infinity} />
          <p className={w.next}>Next: to match these to invoices, <Link href="/control/merchant/wallets">list this wallet</Link> and <Link href="/control/merchant/uploads">upload your invoices</Link>.</p>
        </>
      ) : read.length ? <p className={w.empty}>No USDC or USDT arrived at this address in the last {period(r.days)} on {read.map((k) => k.name).join(", ")}. Try a longer period or another address.</p> : null}
    </section>
  );
}
