"use client";

import { useId, useState } from "react";
import { Result, Submit, useMutation } from "@/components/control/forms";
import s from "@/components/control/control.module.css";
import m from "./merchant.module.css";

/**
 * B3: split one payment across invoices. Amounts are typed as decimals and sent as whole base units and minor units,
 * converted as strings (never through a float). Saving PROPOSES the split; a different person, an Approver, confirms
 * each part. Nothing is shown as done before the server has said so.
 */

const API = "/api/control/merchant/allocations";

/** "1,234.5" with 2 decimals → "123450"; null when it is not a plain decimal with at most that many places. */
export function toWhole(v: string, decimals: number): string | null {
  const t = v.replace(/[,\s]/g, "");
  const m = /^(\d+)(?:\.(\d*))?$/.exec(t);
  if (!m || (m[2] ?? "").length > decimals) return null;
  const whole = (m[1] + (m[2] ?? "").padEnd(decimals, "0")).replace(/^0+(?=\d)/, "");
  return whole;
}
/** "123450" with 2 decimals → "1234.50". */
export function fromWhole(v: string, decimals: number): string {
  if (decimals === 0) return v;
  const p = v.padStart(decimals + 1, "0");
  return `${p.slice(0, -decimals)}.${p.slice(-decimals)}`;
}

export interface EditorRow { orderId: string; baseUnits: string; minor: string }

export function AllocationEditor({ entityId, paymentKey, paymentLabel, symbol, tokenDecimals, currency, fiatDecimals, initial, suggested }: {
  entityId: string; paymentKey: string; paymentLabel: string; symbol: string; tokenDecimals: number; currency: string; fiatDecimals: number;
  initial: EditorRow[]; suggested: boolean;
}) {
  const x = useMutation(`allocate:${paymentKey}`);
  const id = useId();
  const [rows, setRows] = useState(() => (initial.length ? initial : [{ orderId: "", baseUnits: "", minor: "" }]).map((r) => ({
    orderId: r.orderId, token: r.baseUnits ? fromWhole(r.baseUnits, tokenDecimals) : "", fiat: r.minor ? fromWhole(r.minor, fiatDecimals) : "",
  })));
  const [error, setError] = useState<string | null>(null);
  // a suggestion a person changed is their own proposal
  const [edited, setEdited] = useState(false);
  const set = (i: number, k: "orderId" | "token" | "fiat", v: string) => { setEdited(true); setRows((rs) => rs.map((r, j) => (j === i ? { ...r, [k]: v } : r))); };
  return (
    <form className={s.form} autoComplete="off" data-testid="allocation-editor" onSubmit={(ev) => {
      ev.preventDefault();
      const f = new FormData(ev.currentTarget);
      const parts: { orderId: string; amountBaseUnits: string; amountMinor: string }[] = [];
      for (const [i, r] of rows.entries()) {
        const amountBaseUnits = toWhole(r.token, tokenDecimals), amountMinor = toWhole(r.fiat, fiatDecimals);
        if (!r.orderId.trim() || !amountBaseUnits || amountBaseUnits === "0" || amountMinor === null) {
          setError(`Row ${i + 1}: give the invoice, the ${symbol} amount (more than 0, at most ${tokenDecimals} decimals) and the ${currency} amount (at most ${fiatDecimals} decimals).`);
          return;
        }
        parts.push({ orderId: r.orderId.trim(), amountBaseUnits, amountMinor });
      }
      setError(null);
      void x.run("POST", API, { entityId, paymentKey, parts, reason: String(f.get("reason") ?? ""), source: suggested && !edited ? "suggestion" : "person" },
        () => `Proposed: ${paymentLabel} split across ${parts.map((p) => p.orderId).join(", ")}. Nothing is settled until an Approver confirms each part.`);
    }}>
      <fieldset className={s.form}>
        <legend className={s.label}>Split {paymentLabel} across invoices{suggested ? " (suggested; check before proposing)" : ""}</legend>
        {rows.map((r, i) => (
          <div key={i} className={m.allocRow} data-testid={`allocation-row-${i}`}>
            <div className={s.field}>
              <label className={s.label} htmlFor={`${id}-o${i}`}>Invoice, row {i + 1}</label>
              <input className={s.input} id={`${id}-o${i}`} value={r.orderId} onChange={(e) => set(i, "orderId", e.target.value)} required maxLength={200} />
            </div>
            <div className={s.field}>
              <label className={s.label} htmlFor={`${id}-t${i}`}>{symbol} from this payment, row {i + 1}</label>
              <input className={s.input} id={`${id}-t${i}`} value={r.token} onChange={(e) => set(i, "token", e.target.value)} inputMode="decimal" required />
            </div>
            <div className={s.field}>
              <label className={s.label} htmlFor={`${id}-f${i}`}>{currency} it settles, row {i + 1}</label>
              <input className={s.input} id={`${id}-f${i}`} value={r.fiat} onChange={(e) => set(i, "fiat", e.target.value)} inputMode="decimal" required />
            </div>
            {rows.length > 1 ? <div><button type="button" className={`${s.button} ${s.buttonSecondary}`} onClick={() => { setEdited(true); setRows((rs) => rs.filter((_, j) => j !== i)); }}>Remove row {i + 1}</button></div> : null}
          </div>
        ))}
        {rows.length < 50 ? <div><button type="button" className={`${s.button} ${s.buttonSecondary}`} onClick={() => { setEdited(true); setRows((rs) => [...rs, { orderId: "", token: "", fiat: "" }]); }}>Add an invoice</button></div> : null}
      </fieldset>
      <div className={s.field}>
        <label className={s.label} htmlFor={`${id}-r`}>Why this split (kept in the audit log)</label>
        <textarea className={s.input} id={`${id}-r`} name="reason" required minLength={5} maxLength={500} rows={2} />
      </div>
      {error ? <p className={s.small} role="alert">{error}</p> : null}
      <div><Submit busy={x.busy} variant="secondary">Propose this split</Submit></div>
      <Result outcome={x.outcome} />
    </form>
  );
}

/** Confirm (an Approver, not the proposer) or release one allocation. */
export function AllocationAction({ allocationId, action, what }: { allocationId: string; action: "confirm" | "release"; what: string }) {
  const x = useMutation(`allocation:${action}:${allocationId}`);
  const id = useId();
  return (
    <form autoComplete="off" onSubmit={(ev) => {
      ev.preventDefault();
      const f = new FormData(ev.currentTarget);
      void x.run("POST", `${API}/${encodeURIComponent(allocationId)}/${action}`, action === "release" ? { reason: String(f.get("reason") ?? "") } : {},
        () => (action === "confirm" ? `Confirmed: ${what}. The next reconciliation uses it.` : `Released: ${what}. It is kept as history.`));
    }}>
      {action === "release" ? (
        <div className={s.field}>
          <label className={s.label} htmlFor={`${id}-r`}>Why release {what}</label>
          <input className={s.input} id={`${id}-r`} name="reason" required minLength={5} maxLength={500} />
        </div>
      ) : null}
      <Submit busy={x.busy} variant="secondary">{action === "confirm" ? `Confirm ${what}` : `Release ${what}`}</Submit>
      <Result outcome={x.outcome} />
    </form>
  );
}
