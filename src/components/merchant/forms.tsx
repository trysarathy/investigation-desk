"use client";

import { useEffect, useId, useState } from "react";
import { Result, Submit, useMutation } from "@/components/control/forms";
import s from "@/components/control/control.module.css";
import m from "./merchant.module.css";
import { useExceptionOptimism } from "./exception-optimism";

/**
 * Client forms for the merchant screens. Same contract as the rc5 Control forms: each sends the request to
 * /api/control/merchant (session, organisation, exact Origin, Idempotency-Key and role checked there), then reloads
 * the page on success so what is shown is what the database holds, and shows the server's confirmation; a refusal
 * shows the server's message. Nothing is shown as done before the server has said so.
 */

const API = "/api/control/merchant";

export function RunReconciliation({ entityId, entityName }: { entityId: string; entityName: string }) {
  const x = useMutation(`reconcile:${entityId}`);
  const [started, setStarted] = useState<number | null>(null);
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!x.busy || started === null) return;
    const t = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(t);
  }, [x.busy, started]);
  const secs = started !== null && x.busy ? Math.max(0, Math.floor((now - started) / 1000)) : 0;
  return (
    <form autoComplete="off" onSubmit={(ev) => {
      ev.preventDefault();
      const t0 = Date.now();
      setStarted(t0); setNow(t0);
      // feat/chain-live: with live chain reads on, the chain is checked in the background after the run answers
      const q = (d: Record<string, unknown> | null) => (d?.chainChecks as { queued?: number } | undefined)?.queued;
      void x.run("POST", `${API}/reconcile`, { entityId }, (d) => (d?.changed
        ? `Reconciled ${String(d.records ?? "?")} payments for ${entityName}: ${String(d.exceptions ?? 0)} exceptions, ${String(d.journals ?? 0)} journal proposals pending sign-off. The run is on the Runs page.`
        : `Nothing changed for ${entityName}: the same data was already reconciled (input sha256 ${String(d?.inputSha256 ?? "").slice(0, 12)}…).`)
        + (q(d) ? ` Checking the chain for ${q(d)} payments in the background: follow it on the Runs page; the matches update when it is done.` : ""));
    }}>
      <Submit busy={x.busy} variant="secondary">Run reconciliation for {entityId}</Submit>
      {x.busy && started !== null ? <p className={s.small} role="status" aria-live="polite" data-testid={`reconcile-progress-${entityId}`}>Reconciling {entityId}: reading the files, verifying the chain transfers, matching and writing the result; running for {secs} s.</p> : null}
      <Result outcome={x.outcome} />
    </form>
  );
}

export function ScheduleForm({ entityId, localTime, enabled }: { entityId: string; localTime: string; enabled: boolean }) {
  const x = useMutation(`schedule:${entityId}`);
  const id = useId();
  return (
    <form className={s.form} autoComplete="off" onSubmit={(ev) => {
      ev.preventDefault();
      const f = new FormData(ev.currentTarget);
      const on = f.get("enabled") === "on";
      void x.run("POST", `${API}/schedule/${encodeURIComponent(entityId)}`, { localTime: String(f.get("localTime") ?? ""), enabled: on },
        (d) => (d?.enabled ? `Saved: ${entityId} runs every day at ${String(d.localTime ?? "")} merchant time.` : `Saved: ${entityId} has no daily run.`));
    }}>
      <div className={s.field}>
        <label className={s.label} htmlFor={`${id}-t`}>Daily run time for {entityId} (merchant time)</label>
        <input className={s.input} id={`${id}-t`} name="localTime" type="time" required defaultValue={localTime} step={60} />
      </div>
      <div className={s.check}><input id={`${id}-e`} name="enabled" type="checkbox" defaultChecked={enabled} /><label htmlFor={`${id}-e`}>Run {entityId} every day</label></div>
      <div><Submit busy={x.busy} variant="secondary">Save daily run for {entityId}</Submit></div>
      <Result outcome={x.outcome} />
    </form>
  );
}

export function AssignForm({ exceptionId, members, current, me }: { exceptionId: string; members: { userId: string; name: string; role: string }[]; current: string | null; me?: string }) {
  const x = useMutation(`assign:${exceptionId}`);
  const id = useId();
  const opt = useExceptionOptimism();
  const assign = (owner: string) => {
    // optimistic: the chosen owner shows at once; a refusal rolls it back (the server's message shows below)
    const undo = opt?.assign(owner ? members.find((p) => p.userId === owner)?.name ?? null : null);
    void x.run("POST", `${API}/exceptions/${encodeURIComponent(exceptionId)}/assign`, { ownerUserId: owner || null }, (d) => (d?.ownerName ? `Saved: ${String(d.ownerName)} owns this exception.` : "Saved: the exception is unassigned."))
      .then((ok) => { if (!ok) undo?.(); });
  };
  const mayTake = !!me && members.some((p) => p.userId === me);
  return (
    <form className={s.form} autoComplete="off" onSubmit={(ev) => {
      ev.preventDefault();
      assign(String(new FormData(ev.currentTarget).get("owner") ?? ""));
    }}>
      {mayTake ? (
        <div className={s.row}>
          {current === me ? <p className={s.small} data-testid="assigned-to-me">You own this exception.</p> : <button type="button" className={`${s.button} ${s.buttonSecondary}`} disabled={x.busy} onClick={() => assign(me!)}>Assign to me</button>}
        </div>
      ) : null}
      <div className={s.field}>
        <label className={s.label} htmlFor={id}>Owner</label>
        <select className={s.select} id={id} name="owner" defaultValue={current ?? ""}>
          <option value="">Unassigned</option>
          {members.map((p) => <option key={p.userId} value={p.userId}>{p.name} ({p.role === "finance" ? "Finance" : "Payment Operations"})</option>)}
        </select>
      </div>
      <div><Submit busy={x.busy} variant="secondary">Save owner</Submit></div>
      <Result outcome={x.outcome} />
    </form>
  );
}

export function ExceptionNoteForm({ exceptionId, kind }: { exceptionId: string; kind: "note" | "evidence" }) {
  const x = useMutation(`${kind}:${exceptionId}`);
  const id = useId();
  const opt = useExceptionOptimism();
  return (
    <form className={s.form} autoComplete="off" onSubmit={(ev) => {
      ev.preventDefault();
      const f = new FormData(ev.currentTarget);
      const reference = String(f.get("reference") ?? "").trim();
      const undo = opt?.addNote({ kind, body: String(f.get("body") ?? ""), reference: reference || null });
      void x.run("POST", `${API}/exceptions/${encodeURIComponent(exceptionId)}/notes`, { kind, body: String(f.get("body") ?? ""), ...(reference ? { reference } : {}) },
        () => (kind === "evidence" ? "Saved: the evidence is attached (recorded as attached by a person, not as independent evidence)." : "Saved: the note is recorded."))
        .then((ok) => { if (!ok) undo?.(); });
    }}>
      <div className={s.field}>
        <label className={s.label} htmlFor={`${id}-body`}>{kind === "evidence" ? "Evidence description" : "Note"}</label>
        <textarea className={s.textarea} id={`${id}-body`} name="body" required minLength={3} maxLength={2000} />
      </div>
      {kind === "evidence" ? (
        <div className={s.field}>
          <label className={s.label} htmlFor={`${id}-ref`}>Reference (optional)</label>
          <input className={s.input} id={`${id}-ref`} name="reference" maxLength={120} aria-describedby={`${id}-ref-hint`} />
          <span className={s.hint} id={`${id}-ref-hint`}>For example a provider ticket or a payment-link id. No file is stored.</span>
        </div>
      ) : null}
      <div><Submit busy={x.busy}>{kind === "evidence" ? "Attach evidence" : "Add note"}</Submit></div>
      <Result outcome={x.outcome} />
    </form>
  );
}

export function ProposeResolutionForm({ exceptionId, evidence, defaultNote }: { exceptionId: string; evidence: { id: string; label: string }[]; /** pre-filled from the suggested fix; the person edits it */ defaultNote?: string }) {
  const x = useMutation(`resolution:${exceptionId}`);
  const id = useId();
  const opt = useExceptionOptimism();
  return (
    <form className={s.form} autoComplete="off" onSubmit={(ev) => {
      ev.preventDefault();
      const f = new FormData(ev.currentTarget);
      const undo = opt?.propose(String(f.get("note") ?? ""));
      void x.run("POST", `${API}/resolutions`, { exceptionId, note: String(f.get("note") ?? ""), evidenceIds: f.getAll("evidence").map(String) },
        (d) => `Sent for approval: version ${String(d?.version ?? "?")} (sha256 ${String(d?.payloadSha256 ?? "").slice(0, 12)}…) is waiting for a different approver.`)
        .then((ok) => { if (!ok) undo?.(); });
    }}>
      <div className={s.field}>
        <label className={s.label} htmlFor={`${id}-note`}>Proposed resolution</label>
        <textarea className={s.textarea} id={`${id}-note`} name="note" defaultValue={defaultNote ? defaultNote.slice(0, 2000) : undefined} required minLength={10} maxLength={2000} aria-describedby={`${id}-hint`} />
        <span className={s.hint} id={`${id}-hint`}>At least 10 characters. A different person with the Approver role must approve this exact version before the exception is resolved.</span>
      </div>
      <fieldset className={s.fieldset}>
        <legend>Evidence this resolution relies on (at least one)</legend>
        {evidence.length === 0 ? <p className={s.small}>Attach evidence above first; a resolution must cite at least one item.</p> : evidence.map((e) => (
          <div className={s.check} key={e.id}>
            <input type="checkbox" id={`${id}-${e.id}`} name="evidence" value={e.id} defaultChecked />
            <label htmlFor={`${id}-${e.id}`}>{e.label}</label>
          </div>
        ))}
      </fieldset>
      <div><Submit busy={x.busy}>Propose resolution for approval</Submit></div>
      <Result outcome={x.outcome} />
    </form>
  );
}

export function SubmitWriteoff({ writeoffId, amount }: { writeoffId: string; amount: string }) {
  const x = useMutation(`writeoff:${writeoffId}`);
  return (
    <form autoComplete="off" onSubmit={(ev) => {
      ev.preventDefault();
      void x.run("POST", `${API}/writeoffs/${encodeURIComponent(writeoffId)}/propose`, {}, (d) => `Sent for approval: write-off ${amount} v${String(d?.version ?? "?")} (sha256 ${String(d?.payloadSha256 ?? "").slice(0, 12)}…) is waiting for a different approver.`);
    }}>
      <Submit busy={x.busy} variant="secondary">Submit write-off of {amount} for approval</Submit>
      <Result outcome={x.outcome} />
    </form>
  );
}

/**
 * The approver reviews the payload, sees its SHA-256 and submits it with the decision: the server and the database
 * refuse a decision on any other version, by the person who prepared it, or by anyone who is not an Approver.
 */
export function MerchantDecisionForm({ requestId, payloadSha256, version, what }: { requestId: string; payloadSha256: string; version: number; what: string }) {
  const x = useMutation(`decision:${requestId}`);
  const id = useId();
  return (
    <form className={s.form} autoComplete="off" onSubmit={(ev) => {
      ev.preventDefault();
      const submitter = (ev.nativeEvent as SubmitEvent).submitter;
      const f = new FormData(ev.currentTarget, submitter instanceof HTMLButtonElement ? submitter : null);
      const decision = f.get("decision") === "reject" ? "reject" : "approve";
      void x.run("POST", `${API}/approvals/${encodeURIComponent(requestId)}/decision`, { decision, reason: String(f.get("reason") ?? ""), payloadSha256: String(f.get("payloadSha256") ?? "") },
        () => (decision === "approve" ? `Approved ${what} version ${version}. The server recorded your decision.` : `Rejected ${what} version ${version}. Nothing was resolved or written off.`));
    }}>
      <div className={s.field}>
        <label className={s.label} htmlFor={`${id}-hash`}>SHA-256 of the version you reviewed (sent with your decision)</label>
        <input className={`${s.input} ${m.hash}`} id={`${id}-hash`} name="payloadSha256" defaultValue={payloadSha256} readOnly data-testid="approval-hash" aria-describedby={`${id}-hash-hint`} />
        <span className={s.hint} id={`${id}-hash-hint`}>If the proposal changes after you reviewed it, this hash no longer matches and the server refuses the decision.</span>
      </div>
      <div className={s.field}>
        <label className={s.label} htmlFor={`${id}-reason`}>Reason for your decision</label>
        <textarea className={s.textarea} id={`${id}-reason`} name="reason" required minLength={3} maxLength={1000} />
      </div>
      <div className={s.row}>
        <button type="submit" name="decision" value="approve" className={s.button} disabled={x.busy}>Approve version {version}</button>
        <button type="submit" name="decision" value="reject" className={`${s.button} ${s.buttonDanger}`} disabled={x.busy}>Reject</button>
      </div>
      <Result outcome={x.outcome} />
    </form>
  );
}

// --------------------------------------------------------------------------------------------- phase 8

/** A check made in the browser before anything is sent (nothing reached the server). */
function LocalError({ message }: { message: string | null }) {
  return message ? <p role="alert" className={`${s.result} ${s.resultError}`}>Not sent: {message}</p> : null;
}

export function MappingEditor({ merchantOrgId, revision, initial }: { merchantOrgId: string; revision: number; initial: string }) {
  const x = useMutation(`mapping:${merchantOrgId}`);
  const id = useId();
  const [err, setErr] = useState<string | null>(null);
  return (
    <form className={s.form} autoComplete="off" onSubmit={(ev) => {
      ev.preventDefault();
      const text = String(new FormData(ev.currentTarget).get("mapping") ?? "");
      let mapping: unknown;
      try { mapping = JSON.parse(text); } catch { setErr("This is not valid JSON, so nothing was sent. Check the quotes and commas."); return; }
      setErr(null);
      void x.run("POST", `${API}/provider/onboarding/${encodeURIComponent(merchantOrgId)}/mapping`, { mapping, expectedRevision: revision }, (d) => `Saved: ${String(d?.columns ?? "?")} columns mapped (revision ${String(d?.revision ?? "?")}). Configuration only; nothing is connected.`);
    }}>
      <div className={s.field}>
        <label className={s.label} htmlFor={`${id}-m`}>Column mapping (JSON)</label>
        <textarea className={`${s.textarea} ${m.code}`} id={`${id}-m`} name="mapping" required rows={14} defaultValue={initial} spellCheck={false} aria-describedby={`${id}-h`} />
        <span className={s.hint} id={`${id}-h`}>{"Each key is a column header in the provider's export; each value is the Clearline field it fills (orderId, orderAmount, orderCurrency and quoteId are required). The server checks it against the export adapter's schema."}</span>
      </div>
      <div><Submit busy={x.busy}>Save column mapping</Submit></div>
      <LocalError message={err} />
      <Result outcome={x.outcome} />
    </form>
  );
}

type Defaults = { toleranceBps: number; toleranceAbsMinor: string; writeoffThresholdMinor: string; allowImportedBankLinesAsVerified: boolean };
const minorOf = (v: string) => { const t = v.trim(); if (!/^\d{1,13}(\.\d{1,2})?$/.test(t)) return null; const [w, f = ""] = t.split("."); return String(BigInt(w) * 100n + BigInt((f + "00").slice(0, 2))); };
const major = (minor: string) => `${BigInt(minor) / 100n}.${String(BigInt(minor) % 100n).padStart(2, "0")}`;

function PolicyFields({ id, v }: { id: string; v: Defaults }) {
  return (
    <>
      <div className={s.field}><label className={s.label} htmlFor={`${id}-bps`}>Tolerance (basis points of the invoice)</label><input className={s.input} id={`${id}-bps`} name="bps" inputMode="numeric" pattern="[0-9]*" required defaultValue={v.toleranceBps} aria-describedby={`${id}-bps-h`} /><span className={s.hint} id={`${id}-bps-h`}>50 = 0.5%. The band is the larger of this and the fixed amount below.</span></div>
      <div className={s.field}><label className={s.label} htmlFor={`${id}-abs`}>Tolerance cap (entity currency)</label><input className={s.input} id={`${id}-abs`} name="abs" inputMode="decimal" required defaultValue={major(v.toleranceAbsMinor)} /></div>
      <div className={s.field}><label className={s.label} htmlFor={`${id}-wo`}>Largest write-off the engine may propose</label><input className={s.input} id={`${id}-wo`} name="wo" inputMode="decimal" required defaultValue={major(v.writeoffThresholdMinor)} /></div>
      <div className={s.check}><input type="checkbox" id={`${id}-imp`} name="imp" defaultChecked={v.allowImportedBankLinesAsVerified} /><label htmlFor={`${id}-imp`}>Allow imported (not bank-authenticated) bank lines to verify settlement</label></div>
    </>
  );
}
function readPolicy(f: FormData): Defaults | string {
  const bps = Number(f.get("bps"));
  const abs = minorOf(String(f.get("abs") ?? ""));
  const wo = minorOf(String(f.get("wo") ?? ""));
  if (!Number.isInteger(bps) || bps < 0 || bps > 1000) return "Tolerance must be a whole number of basis points from 0 to 1000.";
  if (abs === null || wo === null) return "Amounts must be written like 5.00.";
  return { toleranceBps: bps, toleranceAbsMinor: abs, writeoffThresholdMinor: wo, allowImportedBankLinesAsVerified: f.get("imp") === "on" };
}

export function DefaultsForm({ merchantOrgId, revision, current }: { merchantOrgId: string; revision: number; current: Defaults }) {
  const x = useMutation(`defaults:${merchantOrgId}`);
  const id = useId();
  const [err, setErr] = useState<string | null>(null);
  return (
    <form className={s.form} autoComplete="off" onSubmit={(ev) => {
      ev.preventDefault();
      const d = readPolicy(new FormData(ev.currentTarget));
      if (typeof d === "string") { setErr(d); return; }
      setErr(null);
      void x.run("POST", `${API}/provider/onboarding/${encodeURIComponent(merchantOrgId)}/defaults`, { defaults: d, expectedRevision: revision }, (r) => `Proposed (revision ${String(r?.revision ?? "?")}). The merchant's Admin decides whether to adopt it.`);
    }}>
      <PolicyFields id={id} v={current} />
      <div><Submit busy={x.busy}>Propose these defaults</Submit></div>
      <LocalError message={err} />
      <Result outcome={x.outcome} />
    </form>
  );
}

export function PolicyForm({ entityId, revision, current }: { entityId: string; revision: number; current: Defaults }) {
  const x = useMutation(`policy:${entityId}`);
  const id = useId();
  const [err, setErr] = useState<string | null>(null);
  return (
    <form className={s.form} autoComplete="off" onSubmit={(ev) => {
      ev.preventDefault();
      const d = readPolicy(new FormData(ev.currentTarget));
      if (typeof d === "string") { setErr(d); return; }
      setErr(null);
      void x.run("POST", `${API}/policy/${encodeURIComponent(entityId)}`, { patch: d, expectedRevision: revision }, (r) => `Saved: the matching policy of ${entityId} is now revision ${String(r?.revision ?? "?")}. It applies from the next reconciliation.`);
    }}>
      <PolicyFields id={id} v={current} />
      <div><Submit busy={x.busy}>Save policy for {entityId}</Submit></div>
      <LocalError message={err} />
      <Result outcome={x.outcome} />
    </form>
  );
}

/** v4 M2 (B108): an entity's exception age targets, saved as a new revision of its matching policy (Admin only). */
type Targets = { underpayment: number; unidentified: number; other: number };
const TARGET_FIELDS: readonly { key: keyof Targets; name: string; label: string }[] = [
  { key: "underpayment", name: "under", label: "Underpayments" }, { key: "unidentified", name: "unid", label: "Unidentified payments" }, { key: "other", name: "other", label: "Every other type" },
];
export function AgeTargetsForm({ entityId, revision, current }: { entityId: string; revision: number; current: Targets }) {
  const x = useMutation(`targets:${entityId}`);
  const id = useId();
  const [err, setErr] = useState<string | null>(null);
  return (
    <form className={s.form} autoComplete="off" data-testid={`age-targets-form-${entityId}`} onSubmit={(ev) => {
      ev.preventDefault();
      const f = new FormData(ev.currentTarget);
      const v = TARGET_FIELDS.map((t) => Number(String(f.get(t.name) ?? "").trim()));
      if (v.some((n) => !Number.isInteger(n) || n < 1 || n > 90)) { setErr("Each age target is a whole number of days from 1 to 90."); return; }
      setErr(null);
      void x.run("POST", `${API}/policy/${encodeURIComponent(entityId)}`, { patch: { ageTargetUnderpaymentDays: v[0], ageTargetUnidentifiedDays: v[1], ageTargetOtherDays: v[2] }, expectedRevision: revision },
        (r) => `Saved: the age targets of ${entityId} are in revision ${String(r?.revision ?? "?")} of its policy. The Exceptions screen uses them now.`);
    }}>
      {TARGET_FIELDS.map((t) => (
        <div className={s.field} key={t.key}><label className={s.label} htmlFor={`${id}-${t.name}`}>{t.label} (days)</label>
          <input className={s.input} id={`${id}-${t.name}`} name={t.name} inputMode="numeric" pattern="[0-9]*" required defaultValue={current[t.key]} /></div>
      ))}
      <div><Submit busy={x.busy}>Save age targets for {entityId}</Submit></div>
      <LocalError message={err} />
      <Result outcome={x.outcome} />
    </form>
  );
}

/** v4 (B134): raise a network's confirmation depth for this organisation (Admin with every entity). Never below the minimum. */
export function DepthForm({ network, label, floor, current, revision }: { network: string; label: string; floor: number; current: number; revision: number }) {
  const x = useMutation(`depth:${network}`);
  const id = useId();
  const [err, setErr] = useState<string | null>(null);
  return (
    <form className={s.form} autoComplete="off" data-testid={`depth-form-${network}`} onSubmit={(ev) => {
      ev.preventDefault();
      const n = Number(String(new FormData(ev.currentTarget).get("depth") ?? "").trim());
      if (!Number.isInteger(n)) { setErr("Enter a whole number of blocks."); return; }
      if (n < floor) { setErr(`${label} needs at least ${floor.toLocaleString("en-US")} blocks. A depth can be raised, never lowered below that.`); return; }
      if (n > 10_000) { setErr("At most 10,000 blocks."); return; }
      setErr(null);
      void x.run("POST", `${API}/depths`, { network, confirmations: n, expectedRevision: revision },
        () => `Saved: ${label} now waits for ${n.toLocaleString("en-US")} blocks. The next chain check and matching run use it.`);
    }}>
      <div className={s.field}><label className={s.label} htmlFor={`${id}-d`}>{label}: blocks before final (at least {floor.toLocaleString("en-US")})</label>
        <input className={s.input} id={`${id}-d`} name="depth" inputMode="numeric" pattern="[0-9]*" required defaultValue={current} /></div>
      <div><Submit busy={x.busy}>Save depth for {label}</Submit></div>
      <LocalError message={err} />
      <Result outcome={x.outcome} />
    </form>
  );
}

export function InviteForm({ merchantOrgId }: { merchantOrgId: string }) {
  const x = useMutation(`invite:${merchantOrgId}`);
  const id = useId();
  return (
    <form className={s.form} autoComplete="off" onSubmit={(ev) => {
      ev.preventDefault();
      const f = new FormData(ev.currentTarget);
      void x.run("POST", `${API}/provider/onboarding/${encodeURIComponent(merchantOrgId)}/invitations`, { email: String(f.get("email") ?? ""), role: String(f.get("role") ?? "") },
        (d) => `Invitation recorded for ${String(d?.email ?? "")} (no email sent). An operator accepts it with the command shown in the list.`);
    }}>
      <div className={s.field}><label className={s.label} htmlFor={`${id}-e`}>Email</label><input className={s.input} id={`${id}-e`} name="email" type="email" required maxLength={254} /></div>
      <div className={s.field}>
        <label className={s.label} htmlFor={`${id}-r`}>Role at the merchant</label>
        <select className={s.select} id={`${id}-r`} name="role" defaultValue="viewer" aria-describedby={`${id}-rh`}>
          <option value="viewer">Viewer</option>
        </select>
        <p className={s.hint} id={`${id}-rh`}>A provider can invite read-only Viewers. Roles with authority (Admin, Payment Operations, Finance, Approver) are granted by the merchant&apos;s own Admin.</p>
      </div>
      <div><Submit busy={x.busy}>Record invitation</Submit></div>
      <Result outcome={x.outcome} />
    </form>
  );
}

export function GrantForm({ scope }: { scope: "full" | "aggregates" }) {
  const x = useMutation("grant");
  const next = scope === "full" ? "aggregates" : "full";
  return (
    <form autoComplete="off" onSubmit={(ev) => {
      ev.preventDefault();
      void x.run("POST", `${API}/grant`, { scope: next }, () => (next === "full" ? "Saved: your provider can now read this merchant's rows." : "Saved: your provider sees aggregates only again."));
    }}>
      <Submit busy={x.busy} variant={next === "full" ? "secondary" : "danger"}>{next === "full" ? "Grant the provider full read access" : "Revoke full access (aggregates only)"}</Submit>
      <Result outcome={x.outcome} />
    </form>
  );
}

export function ReviewButtons({ orderId, current }: { orderId: string; current: "correct" | "wrong" | null }) {
  const x = useMutation(`review:${orderId}`);
  return (
    <form autoComplete="off" onSubmit={(ev) => {
      ev.preventDefault();
      const submitter = (ev.nativeEvent as SubmitEvent).submitter;
      const verdict = submitter instanceof HTMLButtonElement && submitter.value === "wrong" ? "wrong" : "correct";
      void x.run("POST", `${API}/reviews/${encodeURIComponent(orderId)}`, { verdict }, () => `Saved: you marked ${orderId} ${verdict}.`);
    }}>
      <div className={s.row}>
        <button type="submit" name="verdict" value="correct" className={`${s.button} ${s.buttonSecondary}`} disabled={x.busy} aria-pressed={current === "correct"} aria-label={`Mark ${orderId} correct`}>Correct</button>
        <button type="submit" name="verdict" value="wrong" className={`${s.button} ${s.buttonSecondary}`} disabled={x.busy} aria-pressed={current === "wrong"} aria-label={`Mark ${orderId} wrong`}>Wrong</button>
      </div>
      <Result outcome={x.outcome} />
    </form>
  );
}

export function MinutesForm({ today }: { today: string }) {
  const x = useMutation("minutes");
  const id = useId();
  return (
    <form className={s.form} autoComplete="off" onSubmit={(ev) => {
      ev.preventDefault();
      const f = new FormData(ev.currentTarget);
      const note = String(f.get("note") ?? "").trim();
      void x.run("POST", `${API}/minutes`, { day: String(f.get("day") ?? ""), minutes: Number(f.get("minutes")), ...(note ? { note } : {}) }, () => "Saved: your minutes are logged.");
    }}>
      <div className={m.inline}>
        <div className={s.field}><label className={s.label} htmlFor={`${id}-d`}>Day</label><input className={s.input} id={`${id}-d`} name="day" type="date" required defaultValue={today} /></div>
        <div className={s.field}><label className={s.label} htmlFor={`${id}-m`}>Minutes spent on reconciliation</label><input className={s.input} id={`${id}-m`} name="minutes" type="number" min={0} max={1440} step={1} required /></div>
        <div className={s.field}><label className={s.label} htmlFor={`${id}-n`}>Note (optional)</label><input className={s.input} id={`${id}-n`} name="note" maxLength={500} /></div>
      </div>
      <div><Submit busy={x.busy}>Log minutes</Submit></div>
      <Result outcome={x.outcome} />
    </form>
  );
}

/** rc7 phase 3b: mark the listed notifications read for the signed-in member. */
export function MarkNotificationsRead({ ids, label }: { ids: string[]; label?: string }) {
  const x = useMutation("notifications:read");
  return (
    <form autoComplete="off" onSubmit={(ev) => { ev.preventDefault(); void x.run("POST", `${API}/notifications/read`, { ids }, (d) => `Marked ${String(d?.marked ?? 0)} notification(s) read.`); }}>
      <Submit busy={x.busy} variant="secondary">{label ?? "Mark all as read"}</Submit>
      <Result outcome={x.outcome} />
    </form>
  );
}

/** rc7 phase 3b: an Approver acknowledges a rule-change notice (the payment stays as a person closed it). */
export function AcknowledgeNotice({ noticeId, orderId }: { noticeId: string; orderId: string }) {
  const x = useMutation(`ack:${noticeId}`);
  const id = useId();
  return (
    <form className={s.form} autoComplete="off" onSubmit={(ev) => {
      ev.preventDefault();
      const note = String(new FormData(ev.currentTarget).get("note") ?? "").trim();
      void x.run("POST", `${API}/notifications/notices/${encodeURIComponent(noticeId)}/acknowledge`, note ? { note } : {}, () => `Acknowledged: ${orderId} stays as a person closed it.`);
    }}>
      <div className={s.field}>
        <label className={s.label} htmlFor={id}>Note for the rule change on {orderId} (optional)</label>
        <input className={s.input} id={id} name="note" maxLength={1000} />
      </div>
      <div><Submit busy={x.busy} variant="secondary">Acknowledge the rule change on {orderId}</Submit></div>
      <Result outcome={x.outcome} />
    </form>
  );
}

/** rc7 phase 3b: an Admin signs a member out everywhere. */
/** Deactivate a member (an unscoped Admin): their membership ends and they are signed out everywhere. Asks first. */
export function DeactivateMember({ userId, name }: { userId: string; name: string }) {
  const x = useMutation(`deactivate:${userId}`);
  return (
    <form autoComplete="off" onSubmit={(ev) => {
      ev.preventDefault();
      if (!window.confirm(`Deactivate ${name}? Their access to this organisation ends now and they are signed out everywhere.`)) return;
      void x.run("POST", `${API}/admin/member-actions/deactivate`, { userId }, (d) => `Deactivated ${name}: ${String(d?.sessionsRevoked ?? 0)} session(s) ended.`);
    }}>
      <Submit busy={x.busy} variant="danger">Deactivate {name}</Submit>
      <Result outcome={x.outcome} />
    </form>
  );
}

export function RevokeSessions({ userId, name }: { userId: string; name: string }) {
  const x = useMutation(`revoke:${userId}`);
  return (
    <form autoComplete="off" onSubmit={(ev) => { ev.preventDefault(); void x.run("POST", `${API}/admin/members/${encodeURIComponent(userId)}/revoke-sessions`, {}, (d) => `Signed ${name} out: ${String(d?.sessionsRevoked ?? 0)} session(s) ended.`); }}>
      <Submit busy={x.busy} variant="secondary">Sign {name} out everywhere</Submit>
      <Result outcome={x.outcome} />
    </form>
  );
}

/** Step 9 (WOW 5): an Admin ends an Auditor's access now (Evidence page; drizzle/0113). */
export function RevokeAuditorGrant({ grantId, who }: { grantId: string; who: string }) {
  const x = useMutation(`revoke-auditor:${grantId}`);
  return (
    <form autoComplete="off" data-testid="revoke-auditor-grant" onSubmit={(ev) => {
      ev.preventDefault();
      if (!window.confirm(`End ${who}'s auditor access now? They will see nothing from their next click. To give access again, ask Clearline support.`)) return;
      void x.run("POST", `${API}/admin/auditor-grants/${encodeURIComponent(grantId)}/revoke`, {}, () => `Access ended for ${who}.`);
    }}>
      <Submit busy={x.busy} variant="danger">End access now</Submit>
      <Result outcome={x.outcome} />
    </form>
  );
}

/** Step 9 (WOW 5): an Admin gives an existing Auditor access to more months (Evidence page; drizzle/0115). */
/** A field that never makes the page wider than the phone (a long auditor name in the select, the month picker). */
const FIELD = { width: "100%", minWidth: 0, maxWidth: "100%", boxSizing: "border-box" } as const;

export function GrantAuditorMonths({ auditors, defaultMonth }: { auditors: { userId: string; who: string }[]; defaultMonth: string }) {
  const x = useMutation("grant-auditor-months");
  const id = useId();
  const [userId, setUserId] = useState(auditors[0]?.userId ?? "");
  const [from, setFrom] = useState(defaultMonth);
  const [to, setTo] = useState(defaultMonth);
  const [days, setDays] = useState("30");
  if (auditors.length === 0) return null;
  const who = auditors.find((a) => a.userId === userId)?.who ?? "the auditor";
  return (
    <form autoComplete="off" data-testid="grant-auditor-months" className={s.form} style={{ gridTemplateColumns: "minmax(0, 1fr)" }} onSubmit={(ev) => {
      ev.preventDefault();
      void x.run("POST", `${API}/admin/auditor-grants`, { userId, from, to, days }, () => `Access given to ${who} for ${from === to ? from : `${from} to ${to}`}.`);
    }}>
      <label htmlFor={`${id}-who`}>Auditor</label>
      <select id={`${id}-who`} style={FIELD} value={userId} onChange={(e) => setUserId(e.target.value)}>
        {auditors.map((a) => <option key={a.userId} value={a.userId}>{a.who}</option>)}
      </select>
      <label htmlFor={`${id}-from`}>First month</label>
      <input id={`${id}-from`} style={FIELD} type="month" required value={from} onChange={(e) => setFrom(e.target.value)} />
      <label htmlFor={`${id}-to`}>Last month</label>
      <input id={`${id}-to`} style={FIELD} type="month" required value={to} onChange={(e) => setTo(e.target.value)} />
      <label htmlFor={`${id}-days`}>Access ends after (days, at most 90)</label>
      <input id={`${id}-days`} style={FIELD} type="number" min={1} max={90} required value={days} onChange={(e) => setDays(e.target.value)} />
      <Submit busy={x.busy}>Give access</Submit>
      <Result outcome={x.outcome} />
    </form>
  );
}
