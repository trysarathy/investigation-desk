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

export function AllocationEditor({ paymentId, currency, initial, initialRule, invoices }: {
  paymentId: string; currency: string; initial: Row[]; initialRule: "M4.split.sum" | "M4.split.manual";
  invoices: { orderId: string; open: string }[];
}) {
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
      void x.run("POST", `${API}/${encodeURIComponent(paymentId)}/draft`, { allocations, ruleId },
        () => (allocations.length ? `Saved a draft allocating payment ${paymentId} to ${allocations.length} invoice(s). Submit it for approval when ready.` : `Cleared the draft allocation of payment ${paymentId}.`));
    }}>
      <datalist id={`${id}-invoices`}>{invoices.map((i) => <option key={i.orderId} value={i.orderId}>{`${i.orderId} · open ${i.open}`}</option>)}</datalist>
      <table className={`${s.table} ${w.editor}`}>
        <caption className={s.small}>Invoices this payment covers (amounts in {currency})</caption>
        <thead><tr><th scope="col">Invoice</th><th scope="col">Amount ({currency})</th><th scope="col"><span className="sr-only">Remove</span></th></tr></thead>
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

export function SubmitAllocation({ paymentId }: { paymentId: string }) {
  const x = useMutation(`allocation-submit:${paymentId}`);
  return (
    <form autoComplete="off" onSubmit={(ev) => {
      ev.preventDefault();
      void x.run("POST", `${API}/${encodeURIComponent(paymentId)}/submit`, {}, (d) => `Sent for approval: allocation of payment ${paymentId} v${String(d?.version ?? "?")} (sha256 ${String(d?.payloadSha256 ?? "").slice(0, 12)}…) is waiting for a different approver.`);
    }}>
      <Submit busy={x.busy}>Submit draft for approval</Submit>
      <Result outcome={x.outcome} />
    </form>
  );
}
