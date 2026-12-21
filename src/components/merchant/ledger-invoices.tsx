"use client";

import { Result, Submit, useMutation } from "@/components/control/forms";

/** v4 P3 (B101): one button that adds the open invoices read from the accounting system to matching. */
export function AddLedgerInvoices({ entityId, count }: { entityId: string; count: number }) {
  const x = useMutation(`ledger-invoices:${entityId}`);
  return (
    <form onSubmit={(ev) => { ev.preventDefault(); void x.run("POST", "/api/control/merchant/invoices/from-ledger", { entityId }, (d) => `Added ${String(d?.added ?? "")} invoice(s). Run a reconciliation to use them.`); }}>
      <Submit busy={x.busy}>{`Add ${count} invoice${count === 1 ? "" : "s"} to matching`}</Submit>
      <Result outcome={x.outcome} />
    </form>
  );
}
