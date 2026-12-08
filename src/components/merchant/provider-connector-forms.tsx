"use client";

import { useId } from "react";
import { Result, Submit, useMutation } from "@/components/control/forms";
import s from "@/components/control/control.module.css";

/**
 * feat/bvnk: Settings → a provider connector (BVNK first). Save its mapping (Finance / Payment Operations), connect it
 * with credentials (Admin; sent once, stored only encrypted, never shown again), replace the credentials (Admin), and
 * Pull now for a date range (Finance / Payment Operations). Every request goes to /api/control/merchant/provider-api,
 * where the session, Origin, Idempotency-Key and role are enforced. Nothing is shown as done before the server says so.
 */
const API = "/api/control/merchant/provider-api";

export function SaveConnectorMapping({ connector, label }: { connector: string; label: string }) {
  const x = useMutation(`connector-template:${connector}`);
  return (
    <form autoComplete="off" onSubmit={(ev) => {
      ev.preventDefault();
      void x.run("POST", `${API}/connectors/${encodeURIComponent(connector)}/template`, {}, () => `${label} mapping saved.`);
    }}>
      <Submit busy={x.busy}>Save the {label} mapping</Submit>
      <Result outcome={x.outcome} />
    </form>
  );
}

function CredentialFields({ id, label }: { id: string; label: string }) {
  return (
    <>
      <div className={s.field}>
        <label className={s.label} htmlFor={`${id}-hid`}>Hawk Auth ID</label>
        <input className={s.input} id={`${id}-hid`} name="hawkId" required minLength={4} maxLength={200} autoComplete="off" spellCheck={false} />
      </div>
      <div className={s.field}>
        <label className={s.label} htmlFor={`${id}-hkey`}>Hawk Auth Key</label>
        <input className={s.input} id={`${id}-hkey`} name="hawkKey" type="password" required minLength={8} maxLength={500} autoComplete="new-password" spellCheck={false} />
      </div>
      <div className={s.field}>
        <label className={s.label} htmlFor={`${id}-wh`}>Webhook public key (optional)</label>
        <input className={s.input} id={`${id}-wh`} name="webhookSecret" type="password" minLength={8} maxLength={500} autoComplete="new-password" spellCheck={false} aria-describedby={`${id}-wh-hint`} />
        <span className={s.hint} id={`${id}-wh-hint`}>From the {label} portal&rsquo;s webhook settings. Without it, webhook deliveries are refused and only Pull now imports.</span>
      </div>
    </>
  );
}
const credentialsOf = (f: FormData) => {
  const c: Record<string, string> = { hawkId: String(f.get("hawkId") ?? "").trim(), hawkKey: String(f.get("hawkKey") ?? "").trim() };
  const w = String(f.get("webhookSecret") ?? "").trim();
  if (w) c.webhookSecret = w;
  return c;
};

export function ConnectConnector({ connector, label, entities }: { connector: string; label: string; entities: { id: string; name: string }[] }) {
  const x = useMutation(`connector-connect:${connector}`);
  const id = useId();
  return (
    <form className={s.form} autoComplete="off" onSubmit={(ev) => {
      ev.preventDefault();
      const f = new FormData(ev.currentTarget);
      const body = {
        connector, entityId: String(f.get("entityId") ?? ""), name: String(f.get("name") ?? "").trim(),
        settings: { environment: String(f.get("environment") ?? "sandbox"), walletId: String(f.get("walletId") ?? "").trim() },
        credentials: credentialsOf(f),
      };
      ev.currentTarget.reset();
      void x.run("POST", `${API}/connections`, body, () => `${label} connected. The credentials are stored encrypted and are not shown again.`);
    }}>
      <div className={s.field}>
        <label className={s.label} htmlFor={`${id}-name`}>Connection name</label>
        <input className={s.input} id={`${id}-name`} name="name" required maxLength={80} defaultValue={label} />
      </div>
      <div className={s.field}>
        <label className={s.label} htmlFor={`${id}-ent`}>Entity</label>
        <select className={s.input} id={`${id}-ent`} name="entityId" required>
          {entities.map((e) => <option key={e.id} value={e.id}>{e.name} ({e.id})</option>)}
        </select>
      </div>
      <div className={s.field}>
        <label className={s.label} htmlFor={`${id}-env`}>Environment</label>
        <select className={s.input} id={`${id}-env`} name="environment" defaultValue="sandbox">
          <option value="sandbox">Sandbox</option>
          <option value="live">Live</option>
        </select>
      </div>
      <div className={s.field}>
        <label className={s.label} htmlFor={`${id}-wallet`}>Wallet ID</label>
        <input className={s.input} id={`${id}-wallet`} name="walletId" required maxLength={100} pattern="[A-Za-z0-9_.:\-]+" spellCheck={false} />
      </div>
      <CredentialFields id={id} label={label} />
      <Submit busy={x.busy}>Connect {label}</Submit>
      <Result outcome={x.outcome} />
    </form>
  );
}

export function ReplaceConnectorCredentials({ connectionId, label }: { connectionId: string; label: string }) {
  const x = useMutation(`connector-creds:${connectionId}`);
  const id = useId();
  return (
    <form className={s.form} autoComplete="off" onSubmit={(ev) => {
      ev.preventDefault();
      const body = credentialsOf(new FormData(ev.currentTarget));
      ev.currentTarget.reset();
      void x.run("POST", `${API}/connections/${encodeURIComponent(connectionId)}/credentials`, body, () => "Credentials replaced (stored encrypted).");
    }}>
      <CredentialFields id={id} label={label} />
      <Submit busy={x.busy} variant="secondary">Replace credentials</Submit>
      <Result outcome={x.outcome} />
    </form>
  );
}

export function PullNow({ connectionId, today }: { connectionId: string; today: string }) {
  const x = useMutation(`connector-pull:${connectionId}`);
  const id = useId();
  const weekAgo = new Date(Date.parse(today) - 6 * 86_400_000).toISOString().slice(0, 10);
  return (
    <form className={s.form} autoComplete="off" onSubmit={(ev) => {
      ev.preventDefault();
      const f = new FormData(ev.currentTarget);
      void x.run("POST", `${API}/connections/${encodeURIComponent(connectionId)}/pull`, { from: String(f.get("from") ?? ""), to: String(f.get("to") ?? "") }, (d) => {
        const p = (d?.pull ?? {}) as Record<string, unknown>;
        return p.status === "unchanged" ? "Pulled: nothing new in that range." : `Pulled ${String(p.records ?? "?")} transaction(s) into a new upload. Review and confirm it on the Uploads page.`;
      });
    }}>
      <div className={s.row}>
        <div className={s.field}>
          <label className={s.label} htmlFor={`${id}-from`}>From</label>
          <input className={s.input} id={`${id}-from`} name="from" type="date" required defaultValue={weekAgo} max={today} />
        </div>
        <div className={s.field}>
          <label className={s.label} htmlFor={`${id}-to`}>To</label>
          <input className={s.input} id={`${id}-to`} name="to" type="date" required defaultValue={today} max={today} />
        </div>
      </div>
      <p className={s.hint}>Days as BVNK counts them (we assume UTC days); from and to are both included.</p>
      <Submit busy={x.busy}>Pull now</Submit>
      <Result outcome={x.outcome} />
    </form>
  );
}
