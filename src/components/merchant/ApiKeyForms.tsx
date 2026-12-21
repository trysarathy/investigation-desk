"use client";

import { useId, useState } from "react";
import { Result, Submit, useMutation } from "@/components/control/forms";
import { API_KEY_DAYS, API_SCOPES, API_SCOPE_HELP } from "@/lib/clearline/api-keys";
import s from "@/components/control/control.module.css";
import d from "./developers.module.css";

const API = "/api/control/merchant/api-keys", FLASH = "api-keys";
const secretOf = (x: Record<string, unknown> | null) => (typeof x?.key === "string" ? x.key : null);

/** The key, once: in memory only (never the flash storage, the address bar or a log). "Done" reloads the list. */
function OneTimeKey({ value, note }: { value: string; note?: string }) {
  const id = useId();
  const [copied, setCopied] = useState<"idle" | "ok" | "failed">("idle");
  return (
    <div role="status" className={d.once} data-testid="one-time-key">
      <p><strong>Copy this key now: it is shown only once.</strong> Clearline keeps a fingerprint of it, not the key. {note}</p>
      <label className={s.label} htmlFor={id}>API key</label>
      <input className={`${s.input} ${d.secret}`} id={id} type="text" readOnly value={value} onFocus={(e) => e.currentTarget.select()} data-testid="one-time-key-value" />
      <p className={d.row}>
        <button type="button" className={s.button} onClick={() => {
          if (!navigator.clipboard) { setCopied("failed"); return; }
          navigator.clipboard.writeText(value).then(() => setCopied("ok"), () => setCopied("failed"));
        }}>Copy key</button>
        <button type="button" className={`${s.button} ${s.buttonSecondary}`} onClick={() => window.location.reload()}>Done</button>
      </p>
      <p className={s.small} aria-live="polite">{copied === "ok" ? "Copied." : copied === "failed" ? "Copying is not available here: select the key and copy it." : ""}</p>
    </div>
  );
}

export function CreateApiKeyForm() {
  const x = useMutation(FLASH), id = useId();
  const [key, setKey] = useState<string | null>(null);
  if (key) return <OneTimeKey value={key} />;
  return (
    <form method="post" className={s.form} autoComplete="off" onSubmit={(ev) => {
      ev.preventDefault();
      const f = new FormData(ev.currentTarget);
      void x.run("POST", `${API}/create`, { name: String(f.get("name") ?? ""), days: String(f.get("days")), scopes: f.getAll("scope").map(String) }, () => "", (r) => { setKey(secretOf(r)); return secretOf(r) !== null; });
    }}>
      <div className={s.field}>
        <label className={s.label} htmlFor={`${id}-n`}>Name</label>
        <input className={s.input} id={`${id}-n`} name="name" required maxLength={60} aria-describedby={`${id}-nh`} />
        <p className={`${s.small} ${s.muted}`} id={`${id}-nh`}>What will use it, e.g. Data warehouse sync.</p>
      </div>
      <fieldset className={d.scopes}>
        <legend className={s.label}>Scopes (read only)</legend>
        {API_SCOPES.map((v) => <label key={v}><input type="checkbox" name="scope" value={v} defaultChecked={v === "transfers:read"} /> <code>{v}</code> <span className={s.muted}>{API_SCOPE_HELP[v]}</span></label>)}
      </fieldset>
      <div className={s.field}>
        <label className={s.label} htmlFor={`${id}-d`}>Expires after</label>
        <select className={s.select} id={`${id}-d`} name="days" defaultValue="90">{API_KEY_DAYS.map((n) => <option key={n} value={n}>{n} days</option>)}</select>
      </div>
      <div><Submit busy={x.busy}>Create key</Submit></div>
      <Result outcome={x.outcome} />
    </form>
  );
}

export function RotateApiKey({ keyId }: { keyId: string }) {
  const x = useMutation(FLASH);
  const [key, setKey] = useState<string | null>(null);
  if (key) return <OneTimeKey value={key} note="The old key stops in 24 hours at the latest." />;
  return (
    <form method="post" onSubmit={(ev) => { ev.preventDefault(); void x.run("POST", `${API}/rotate`, { keyId }, () => "", (r) => { setKey(secretOf(r)); return secretOf(r) !== null; }); }}>
      <Submit busy={x.busy} variant="secondary">Make the new key</Submit>
      <Result outcome={x.outcome} />
    </form>
  );
}
