"use client";

import { useId, useState } from "react";
import { Result, Submit, useMutation } from "@/components/control/forms";
import { post, reloadWith } from "@/components/merchant/upload-forms";
import s from "@/components/control/control.module.css";
import m from "@/components/merchant/merchant.module.css";
import { DOCUMENT_FIELDS, DOCUMENT_LABELS, PARTY_ROLES, PARTY_ROLE_LABELS, PRESENTED_TYPES, type DocumentType } from "@/lib/trade/types";

/**
 * Trade finance forms (CLEARLINE_TRADE_FINANCE=1). Same contract as every Control form: the request goes to
 * /api/control/merchant/trade (session, organisation, exact Origin, Idempotency-Key and role checked there), the page
 * reloads on success so it shows what the database holds, and a refusal shows the server's message.
 */
const API = "/api/control/merchant/trade";

export function NewCaseForm() {
  const x = useMutation("trade:new");
  const id = useId();
  return (
    <form className={s.form} autoComplete="off" onSubmit={(ev) => {
      ev.preventDefault();
      const f = new FormData(ev.currentTarget);
      void x.run("POST", `${API}/cases`, { reference: String(f.get("reference") ?? ""), title: String(f.get("title") ?? "") }, (d) => `Saved: trade case ${String(d?.reference ?? "")} is open.`);
    }}>
      <div className={m.formGrid}>
        <div className={s.field}>
          <label className={s.label} htmlFor={`${id}-ref`}>Reference</label>
          <input className={s.input} id={`${id}-ref`} name="reference" required maxLength={64} pattern="[A-Za-z0-9][A-Za-z0-9._/\-]{0,63}" aria-describedby={`${id}-ref-hint`} />
          <span className={s.hint} id={`${id}-ref-hint`}>Your own reference, e.g. the credit number. Letters, digits, dots, dashes, slashes.</span>
        </div>
        <div className={s.field}>
          <label className={s.label} htmlFor={`${id}-title`}>Title</label>
          <input className={s.input} id={`${id}-title`} name="title" required minLength={3} maxLength={200} />
        </div>
      </div>
      <div><Submit busy={x.busy}>Open trade case</Submit></div>
      <Result outcome={x.outcome} />
    </form>
  );
}

function useUpload(flash: string) {
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  async function send(url: string, body: FormData, ok: (d: Record<string, unknown> | null) => string) {
    setState({ busy: true, error: null });
    const r = await post(url, body);
    if (!r.ok) {
      const choices = (r.data?.error as { choices?: string[] } | undefined)?.choices;
      setState({ busy: false, error: `${r.message}${choices?.length && !r.message.includes(choices[0]) ? ` ${choices.join(" ")}` : ""}` });
      return;
    }
    reloadWith(flash, ok(r.data));
  }
  return { ...state, send };
}

function UploadResult({ busy, error }: { busy: boolean; error: string | null }) {
  if (error) return <p role="alert" className={`${s.result} ${s.resultError}`}>Refused: {error}</p>;
  return <p role="status" className={`${s.result} ${s.resultOk}`}>{busy ? "Sending to the server…" : ""}</p>;
}

export function Mt700Form({ caseId }: { caseId: string }) {
  const u = useUpload(`trade:mt700:${caseId}`);
  const id = useId();
  return (
    <form className={s.form} autoComplete="off" onSubmit={(ev) => {
      ev.preventDefault();
      void u.send(`${API}/cases/${caseId}/mt700`, new FormData(ev.currentTarget), (d) => `Saved: terms version ${String(d?.version ?? "")} read from the MT700 (${String(d?.parties ?? 0)} parties).`);
    }}>
      <div className={s.field}>
        <label className={s.label} htmlFor={`${id}-file`}>SWIFT MT700 file</label>
        <input className={s.input} id={`${id}-file`} name="file" type="file" required accept=".txt,.fin,.mt700,text/plain" aria-describedby={`${id}-hint`} />
        <span className={s.hint} id={`${id}-hint`}>A text file with the credit&apos;s fields (:20:, :32B:, :31D:, …). Every problem is listed if it cannot be read; nothing is stored then.</span>
      </div>
      <div><Submit busy={u.busy}>Import MT700</Submit></div>
      <UploadResult busy={u.busy} error={u.error} />
    </form>
  );
}

export function ManualTermsForm({ caseId }: { caseId: string }) {
  const x = useMutation(`trade:terms:${caseId}`);
  const id = useId();
  const field = (name: string, label: string, opts: { type?: string; required?: boolean; hint?: string; def?: string } = {}) => (
    <div className={s.field}>
      <label className={s.label} htmlFor={`${id}-${name}`}>{label}</label>
      <input className={s.input} id={`${id}-${name}`} name={name} type={opts.type ?? "text"} required={opts.required} defaultValue={opts.def} aria-describedby={opts.hint ? `${id}-${name}-hint` : undefined} />
      {opts.hint ? <span className={s.hint} id={`${id}-${name}-hint`}>{opts.hint}</span> : null}
    </div>
  );
  const yesNo = (v: FormDataEntryValue | null) => (v === "yes" ? true : v === "no" ? false : null);
  return (
    <form className={s.form} autoComplete="off" onSubmit={(ev) => {
      ev.preventDefault();
      const f = new FormData(ev.currentTarget);
      const g = (k: string) => String(f.get(k) ?? "").trim();
      const num = (k: string) => (g(k) === "" ? undefined : g(k));
      void x.run("POST", `${API}/cases/${caseId}/terms`, {
        lcNumber: g("lcNumber"), currency: g("currency"), amount: g("amount"), tolerancePlusPct: num("tolerancePlusPct"), toleranceMinusPct: num("toleranceMinusPct"),
        expiryDate: g("expiryDate"), expiryPlace: g("expiryPlace"), latestShipmentDate: g("latestShipmentDate"), presentationPeriodDays: num("presentationPeriodDays"),
        portOfLoading: g("portOfLoading"), portOfDischarge: g("portOfDischarge"), goodsDescription: g("goodsDescription"), quantity: g("quantity"), quantityUnit: g("quantityUnit"),
        requiredDocuments: f.getAll("requiredDocuments").map(String), partialShipmentsAllowed: yesNo(f.get("partial")), transhipmentAllowed: yesNo(f.get("tranship")),
        insuranceCoverPct: num("insuranceCoverPct"), tenor: g("tenor"),
      }, (d) => `Saved: terms version ${String(d?.version ?? "")} entered.`);
    }}>
      <div className={m.formGrid}>
        {field("lcNumber", "Credit number")}
        {field("currency", "Currency", { required: true, def: "USD" })}
        {field("amount", "Amount", { required: true, hint: "Exact, e.g. 100000.00 (never rounded)." })}
        {field("tolerancePlusPct", "Tolerance + %", { type: "number", def: "0" })}
        {field("toleranceMinusPct", "Tolerance − %", { type: "number", def: "0" })}
        {field("expiryDate", "Expiry date", { type: "date", required: true })}
        {field("expiryPlace", "Expiry place")}
        {field("latestShipmentDate", "Latest shipment date", { type: "date" })}
        {field("presentationPeriodDays", "Presentation period (days)", { type: "number", hint: "Empty: 21 calendar days after shipment, before expiry." })}
        {field("portOfLoading", "Port of loading")}
        {field("portOfDischarge", "Port of discharge")}
        {field("quantity", "Quantity")}
        {field("quantityUnit", "Quantity unit")}
        {field("insuranceCoverPct", "Insurance cover %", { type: "number", def: "110" })}
        {field("tenor", "Drafts at (tenor)", { hint: "e.g. 90 days after sight." })}
      </div>
      <div className={s.field}>
        <label className={s.label} htmlFor={`${id}-goods`}>Goods description</label>
        <textarea className={s.textarea} id={`${id}-goods`} name="goodsDescription" maxLength={4000} />
      </div>
      <fieldset className={s.fieldset}>
        <legend className={s.label}>Documents required</legend>
        {PRESENTED_TYPES.map((d) => <label key={d} className={s.check}><input type="checkbox" name="requiredDocuments" value={d} /> {DOCUMENT_LABELS[d]}</label>)}
      </fieldset>
      <div className={m.formGrid}>
        {(["partial", "tranship"] as const).map((k) => (
          <div className={s.field} key={k}>
            <label className={s.label} htmlFor={`${id}-${k}`}>{k === "partial" ? "Partial shipments" : "Transhipment"}</label>
            <select className={s.select} id={`${id}-${k}`} name={k} defaultValue="">
              <option value="">Not stated</option><option value="yes">Allowed</option><option value="no">Not allowed</option>
            </select>
          </div>
        ))}
      </div>
      <div><Submit busy={x.busy}>Save terms</Submit></div>
      <Result outcome={x.outcome} />
    </form>
  );
}

export function PartyForm({ caseId }: { caseId: string }) {
  const x = useMutation(`trade:party:${caseId}`);
  const id = useId();
  return (
    <form className={s.form} autoComplete="off" onSubmit={(ev) => {
      ev.preventDefault();
      const f = new FormData(ev.currentTarget);
      const g = (k: string) => String(f.get(k) ?? "").trim();
      void x.run("POST", `${API}/cases/${caseId}/parties`, { role: g("role"), name: g("name"), address: g("address") || undefined, country: g("country") || undefined, identifier: g("identifier") || undefined },
        () => "Saved: the party is recorded.");
    }}>
      <div className={m.formGrid}>
        <div className={s.field}>
          <label className={s.label} htmlFor={`${id}-role`}>Role</label>
          <select className={s.select} id={`${id}-role`} name="role">{PARTY_ROLES.map((r) => <option key={r} value={r}>{PARTY_ROLE_LABELS[r]}</option>)}</select>
        </div>
        <div className={s.field}><label className={s.label} htmlFor={`${id}-name`}>Name</label><input className={s.input} id={`${id}-name`} name="name" required maxLength={200} /></div>
        <div className={s.field}><label className={s.label} htmlFor={`${id}-country`}>Country (2 letters)</label><input className={s.input} id={`${id}-country`} name="country" maxLength={2} /></div>
        <div className={s.field}><label className={s.label} htmlFor={`${id}-ident`}>BIC or other identifier</label><input className={s.input} id={`${id}-ident`} name="identifier" maxLength={64} /></div>
      </div>
      <div className={s.field}><label className={s.label} htmlFor={`${id}-addr`}>Address</label><input className={s.input} id={`${id}-addr`} name="address" maxLength={500} /></div>
      <div><Submit busy={x.busy} variant="secondary">Record party</Submit></div>
      <Result outcome={x.outcome} />
    </form>
  );
}

export function DocumentForm({ caseId }: { caseId: string }) {
  const u = useUpload(`trade:doc:${caseId}`);
  const id = useId();
  const [type, setType] = useState<DocumentType>("commercial_invoice");
  return (
    <form className={s.form} autoComplete="off" onSubmit={(ev) => {
      ev.preventDefault();
      const f = new FormData(ev.currentTarget);
      void u.send(`${API}/cases/${caseId}/documents`, f, (d) => `Saved: ${DOCUMENT_LABELS[type].toLowerCase()} version ${String(d?.version ?? "")} stored (sha256 ${String(d?.sha256 ?? "").slice(0, 12)}…).`);
    }}>
      <div className={m.formGrid}>
        <div className={s.field}>
          <label className={s.label} htmlFor={`${id}-type`}>Document</label>
          <select className={s.select} id={`${id}-type`} name="docType" value={type} onChange={(e) => setType(e.target.value as DocumentType)}>
            {PRESENTED_TYPES.map((d) => <option key={d} value={d}>{DOCUMENT_LABELS[d]}</option>)}
          </select>
        </div>
        <div className={s.field}>
          <label className={s.label} htmlFor={`${id}-file`}>File</label>
          <input className={s.input} id={`${id}-file`} name="file" type="file" required accept=".pdf,.png,.jpg,.jpeg,.json,.txt" aria-describedby={`${id}-file-hint`} />
          <span className={s.hint} id={`${id}-file-hint`}>PDF, PNG, JPEG, plain text, or a structured trade-document JSON (its key fields are read from it; leave the fields below empty). Up to 10 MB. A new upload is a new version.</span>
        </div>
      </div>
      <fieldset className={s.fieldset}>
        <legend className={s.label}>Key fields of the {DOCUMENT_LABELS[type].toLowerCase()}</legend>
        <div className={m.formGrid}>
          {DOCUMENT_FIELDS[type].map((fd) => (
            <div className={s.field} key={`${type}-${fd.key}`}>
              <label className={s.label} htmlFor={`${id}-f-${fd.key}`}>{fd.label}{fd.required ? " (required)" : ""}</label>
              {fd.kind === "longtext" ? <textarea className={s.textarea} id={`${id}-f-${fd.key}`} name={`f_${fd.key}`} maxLength={1000} />
                : <input className={s.input} id={`${id}-f-${fd.key}`} name={`f_${fd.key}`} type={fd.kind === "date" ? "date" : "text"} maxLength={fd.kind === "currency" ? 3 : 1000} />}
            </div>
          ))}
        </div>
      </fieldset>
      <div><Submit busy={u.busy}>Upload document</Submit></div>
      <UploadResult busy={u.busy} error={u.error} />
    </form>
  );
}

export function CrossCheckForm({ caseId, today }: { caseId: string; today: string }) {
  const x = useMutation(`trade:check:${caseId}`);
  const id = useId();
  return (
    <form className={s.form} autoComplete="off" onSubmit={(ev) => {
      ev.preventDefault();
      const p = String(new FormData(ev.currentTarget).get("presentationDate") ?? "");
      void x.run("POST", `${API}/cases/${caseId}/check`, { presentationDate: p || null }, (d) => d?.changed === false
        ? `Nothing changed: the same documents and terms were already checked (${String(d?.findings ?? 0)} possible discrepancies).`
        : `Cross-check run: ${String(d?.findings ?? 0)} possible discrepancies for the examiner.`);
    }}>
      <div className={m.inline}>
        <div className={s.field}>
          <label className={s.label} htmlFor={`${id}-p`}>Presentation date</label>
          <input className={s.input} id={`${id}-p`} name="presentationDate" type="date" defaultValue={today} />
        </div>
        <div><Submit busy={x.busy}>Run cross-check</Submit></div>
      </div>
      <Result outcome={x.outcome} />
    </form>
  );
}

export function DecisionForm({ findingId, code }: { findingId: string; code: string }) {
  const x = useMutation(`trade:finding:${findingId}`);
  const id = useId();
  const [decision, setDecision] = useState<"accept" | "reject" | null>(null);
  return (
    <form className={s.form} autoComplete="off" data-testid={`decide-${code}`} onSubmit={(ev) => {
      ev.preventDefault();
      const reason = String(new FormData(ev.currentTarget).get("reason") ?? "");
      const d = decision ?? "accept";
      void x.run("POST", `${API}/findings/${findingId}/decision`, { decision: d, reason }, () => `Saved: the finding is ${d === "accept" ? "accepted as a discrepancy" : "rejected (not a discrepancy)"}.`);
    }}>
      <div className={s.field}>
        <label className={s.label} htmlFor={`${id}-reason`}>Reason</label>
        <textarea className={s.textarea} id={`${id}-reason`} name="reason" required minLength={3} maxLength={1000} aria-describedby={`${id}-hint`} />
        <span className={s.hint} id={`${id}-hint`}>Accept: you confirm it is a discrepancy. Reject: it is not. Your decision is final and recorded with your name.</span>
      </div>
      <div className={m.actions}>
        <button type="submit" className={s.button} disabled={x.busy} onClick={() => setDecision("accept")}>Accept finding</button>
        <button type="submit" className={`${s.button} ${s.buttonSecondary}`} disabled={x.busy} onClick={() => setDecision("reject")}>Reject finding</button>
      </div>
      <Result outcome={x.outcome} />
    </form>
  );
}

export function PaymentLinkForm({ caseId }: { caseId: string }) {
  const x = useMutation(`trade:pay:${caseId}`);
  const id = useId();
  const [kind, setKind] = useState<"payment" | "bank_line" | "chain_transfer">("bank_line");
  return (
    <form className={s.form} autoComplete="off" onSubmit={(ev) => {
      ev.preventDefault();
      const f = new FormData(ev.currentTarget);
      const g = (k: string) => String(f.get(k) ?? "").trim();
      const body = kind === "payment" ? { kind, orderId: g("orderId") } : kind === "bank_line" ? { kind, bankLineId: g("bankLineId") } : { kind, network: g("network"), txHash: g("txHash"), logIndex: g("logIndex") || "0" };
      void x.run("POST", `${API}/cases/${caseId}/payments`, { ...body, ...(g("note") ? { note: g("note") } : {}) }, () => "Saved: the record is linked to the case.");
    }}>
      <div className={m.formGrid}>
        <div className={s.field}>
          <label className={s.label} htmlFor={`${id}-kind`}>Record</label>
          <select className={s.select} id={`${id}-kind`} name="kind" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            <option value="bank_line">Bank line</option><option value="payment">Reconciled payment (order id)</option><option value="chain_transfer">Stablecoin transfer</option>
          </select>
        </div>
        {kind === "payment" ? <div className={s.field}><label className={s.label} htmlFor={`${id}-o`}>Order id</label><input className={s.input} id={`${id}-o`} name="orderId" required maxLength={64} /></div> : null}
        {kind === "bank_line" ? <div className={s.field}><label className={s.label} htmlFor={`${id}-b`}>Bank line id</label><input className={s.input} id={`${id}-b`} name="bankLineId" required maxLength={128} /></div> : null}
        {kind === "chain_transfer" ? <>
          <div className={s.field}><label className={s.label} htmlFor={`${id}-n`}>Network</label><input className={s.input} id={`${id}-n`} name="network" required maxLength={32} /></div>
          <div className={s.field}><label className={s.label} htmlFor={`${id}-h`}>Transaction hash</label><input className={s.input} id={`${id}-h`} name="txHash" required maxLength={128} /></div>
          <div className={s.field}><label className={s.label} htmlFor={`${id}-l`}>Log index</label><input className={s.input} id={`${id}-l`} name="logIndex" type="number" min={0} defaultValue="0" /></div>
        </> : null}
        <div className={s.field}><label className={s.label} htmlFor={`${id}-note`}>Note (optional)</label><input className={s.input} id={`${id}-note`} name="note" maxLength={500} /></div>
      </div>
      <div><Submit busy={x.busy} variant="secondary">Link record</Submit></div>
      <Result outcome={x.outcome} />
    </form>
  );
}
