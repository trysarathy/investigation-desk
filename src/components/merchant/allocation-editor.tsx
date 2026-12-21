"use client";

import { useId, useState } from "react";
import { Result, Submit, useMutation } from "@/components/control/forms";
import s from "@/components/control/control.module.css";
import w from "./workbench.module.css";

/**
 * feat/split-payments: a simple editor for a payment's allocation set. Add, remove or change rows, then save the set as
 * a draft (the server validates it: no over-allocation beyond tolerance, same currency, invoices of the payment's
 * entity). A saved draft is then submitted for a DIFFERENT approver's decision. Nothing is allocated before that.
 */

const API = "/api/control/merchant/allocations";
interface Row { orderId: string; amount: string }
/** v4 P3: what a receipt (a transfer no provider record claims) is valued at. The token is never assumed to be worth one dollar. */
export interface RateField { symbol: string; currencies: string[]; currency: string; rate: string; source: string; stated: boolean }

export function AllocationEditor({ paymentId, currency, initial, initialRule, invoices, name = paymentId, rate }: {
  paymentId: string; currency: string; initial: Row[]; initialRule: "M4.split.sum" | "M4.split.manual";
  invoices: { orderId: string; open: string }[]; name?: string; rate?: RateField;
}) {
  const [val, setVal] = useState(rate);
  const [rateTouched, setRateTouched] = useState(!!rate?.stated);
  const edit = (patch: Partial<RateField>) => { setRateTouched(true); setVal((v) => (v ? { ...v, ...patch } : v)); };
  const [rows, setRows] = useState<Row[]>(initial.length ? initial : [{ orderId: "", amount: "" }]);
  const [touched, setTouched] = useState(false);
  const x = useMutation(`allocation:${paymentId}`);
  const id = useId();
  const set = (i: number, patch: Partial<Row>) => { setTouched(true); setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r))); };
  return (
    <form className={s.form} autoComplete="off" data-testid="allocation-editor" onSubmit={(ev) => {
      ev.preventDefault();
      const allocations = rows.filter((r) => r.orderId.trim() || r.amount.trim()).map((r) => ({ orderId: r.orderId.trim(), amount: r.amount.trim() }));
      // the engine's rule stands only for its own suggestion, unchanged; any edit makes it a person's allocation
      const ruleId = !touched && initialRule === "M4.split.sum" ? "M4.split.sum" : "M4.split.manual";
      void x.run("POST", `${API}/${encodeURIComponent(paymentId)}/draft`, { allocations, ruleId, ...(val && rateTouched && val.rate.trim() ? { rate: { currency: val.currency, rate: val.rate.trim(), source: val.source.trim() } } : {}) },
        () => (allocations.length ? `Saved a draft allocating payment ${name} to ${allocations.length} invoice(s). Submit it for approval when ready.` : `Cleared the draft allocation of payment ${name}.`));
    }}>
      <datalist id={`${id}-invoices`}>{invoices.map((i) => <option key={i.orderId} value={i.orderId}>{`${i.orderId} · open ${i.open}`}</option>)}</datalist>
      {val ? (
        <fieldset className={w.rate} data-testid="receipt-rate">
          <legend>Rate used</legend>
          <label>Currency <select value={val.currency} onChange={(e) => edit({ currency: e.target.value, rate: "", source: "" })}>{val.currencies.map((c) => <option key={c}>{c}</option>)}</select></label>
          <label>{val.currency} for 1 {val.symbol} <input inputMode="decimal" value={val.rate} required onChange={(e) => edit({ rate: e.target.value })} /></label>
          <label>Where the rate is from <input value={val.source} required minLength={3} maxLength={150} onChange={(e) => edit({ source: e.target.value })} /></label>
          <p className={s.small}>Use the rate at the time of the payment. The approver sees this rate and its source; it is used for this payment only. To record one for the whole day, use <a href="/control/merchant/settings?tab=rates">Exchange rates</a>.</p>
        </fieldset>
      ) : null}
      <table className={`${s.table} ${w.editor}`}>
        <caption className={s.small}>Invoices this payment covers (amounts in {val?.currency ?? currency})</caption>
        <thead><tr><th scope="col">Invoice</th><th scope="col">Amount ({val?.currency ?? currency})</th><th scope="col"><span className="sr-only">Remove</span></th></tr></thead>
        <tbody>{rows.map((r, i) => (
          <tr key={i}>
            <td><input aria-label={`Invoice for row ${i + 1}`} list={`${id}-invoices`} value={r.orderId} onChange={(e) => set(i, { orderId: e.target.value })} /></td>
            <td><input aria-label={`Amount for row ${i + 1}`} inputMode="decimal" value={r.amount} onChange={(e) => set(i, { amount: e.target.value })} /></td>
            <td><button type="button" className="btn btn-sm" onClick={() => { setTouched(true); setRows(rows.filter((_, j) => j !== i)); }}>Remove</button></td>
          </tr>
        ))}</tbody>
      </table>
      <p className={s.row}>
        <button type="button" className="btn btn-sm" onClick={() => { setTouched(true); setRows([...rows, { orderId: "", amount: "" }]); }}>Add invoice</button>
        <Submit busy={x.busy} variant="secondary">Save draft</Submit>
      </p>
      <Result outcome={x.outcome} />
    </form>
  );
}

export function SubmitAllocation({ paymentId, name = paymentId }: { paymentId: string; name?: string }) {
  const x = useMutation(`allocation-submit:${paymentId}`);
  return (
    <form autoComplete="off" onSubmit={(ev) => {
      ev.preventDefault();
      void x.run("POST", `${API}/${encodeURIComponent(paymentId)}/submit`, {}, (d) => `Sent for approval: allocation of payment ${name} v${String(d?.version ?? "?")} (sha256 ${String(d?.payloadSha256 ?? "").slice(0, 12)}…) is waiting for a different approver.`);
    }}>
      <Submit busy={x.busy}>Submit draft for approval</Submit>
      <Result outcome={x.outcome} />
    </form>
  );
}
