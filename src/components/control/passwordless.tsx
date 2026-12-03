"use client";

import { useEffect, useState, type FormEvent } from "react";
import s from "./control.module.css";
import p from "./passwordless.module.css";
import { Submit } from "./forms";

/**
 * v1/email-access: "Sign in with Google" and "Email me a sign-in code" on the sign-in page, shown only when the
 * deployment has them on (src/server/auth-methods.ts). Every answer shown is the server's, and the server answers the
 * same for an invited, an unknown or a refused address, so this page never reveals who has an account.
 *
 * The code form opens on request (a button), so the page's password form keeps its labels and is the only "Email"
 * field until then; the code form's field is "E-mail address".
 */
const NEUTRAL_SEND = "If this address is invited to Clearline, a code is on its way. It works once, for 10 minutes.";
const GENERIC_CODE = "That code did not work. It may be wrong, expired or already used. Ask for a new code and try again.";

async function postJson(url: string, body: unknown): Promise<{ ok: boolean; status: number; data: Record<string, unknown> | null }> {
  const res = await fetch(url, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { ok: res.ok, status: res.status, data: (await res.json().catch(() => null)) as Record<string, unknown> | null };
}
const serverMessage = (d: Record<string, unknown> | null) => (d?.error as { message?: string } | undefined)?.message ?? (typeof d?.message === "string" ? d.message : null);

export function PasswordlessSignIn({ google, emailCode, googleError }: { google: boolean; emailCode: boolean; googleError: string | null }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(googleError);

  async function withGoogle() {
    setBusy(true); setError(null);
    try {
      const r = await postJson("/api/auth/sign-in/social", {});
      const url = typeof r.data?.url === "string" ? r.data.url : null;
      // the only place this page leaves Clearline: a top-level navigation to Google's account chooser
      if (r.ok && url && url.startsWith("https://accounts.google.com/")) { window.location.assign(url); return; }
      setError(r.status === 429 ? "Too many sign-in attempts. Wait a few minutes, then try again." : "Sign in with Google is not available right now. Try again, or use another way to sign in.");
    } catch { setError("The server could not be reached."); }
    setBusy(false);
  }

  if (!google && !emailCode) return null;
  return (
    <section className={p.methods} aria-label="Sign in without a password" data-testid="passwordless">
      {error ? <p role="alert" className={`${s.result} ${s.resultError}`} data-testid="passwordless-error">{error}</p> : null}
      {google ? (
        <button type="button" className={`${s.button} ${s.buttonSecondary} ${p.wide}`} onClick={withGoogle} disabled={busy} aria-disabled={busy} data-testid="google-sign-in">
          {busy ? "Opening Google…" : "Sign in with Google"}
        </button>
      ) : null}
      {emailCode ? (open ? <EmailCodeForm onCancel={() => setOpen(false)} /> : (
        <button type="button" className={`${s.button} ${s.buttonSecondary} ${p.wide}`} onClick={() => { setOpen(true); setError(null); }} data-testid="email-code-open">
          Email me a sign-in code
        </button>
      )) : null}
      <p className={p.divider}><span>or sign in with your password</span></p>
    </section>
  );
}

function EmailCodeForm({ onCancel }: { onCancel: () => void }) {
  const [step, setStep] = useState<{ email: string; note: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    const email = String(new FormData(ev.currentTarget).get("address") ?? "").trim();
    setBusy(true); setError(null);
    try {
      const r = await postJson("/api/auth/email-otp/send-verification-otp", { email, type: "sign-in" });
      if (r.ok) setStep({ email, note: serverMessage(r.data) ?? NEUTRAL_SEND });
      else setError(r.status === 429 ? (serverMessage(r.data) ?? "Too many code requests. Try again later.") : (serverMessage(r.data) ?? "Enter your e-mail address."));
    } catch { setError("The server could not be reached."); }
    setBusy(false);
  }
  async function verify(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    if (!step) return;
    const otp = String(new FormData(ev.currentTarget).get("code") ?? "").replace(/\s/g, "");
    setBusy(true); setError(null);
    try {
      const r = await postJson("/api/auth/sign-in/email-otp", { email: step.email, otp });
      if (r.ok) { window.location.assign("/control/home"); return; }
      setError(r.status === 429 ? (serverMessage(r.data) ?? "Too many attempts. Wait a few minutes, then try again.") : GENERIC_CODE);
    } catch { setError("The server could not be reached."); }
    setBusy(false);
  }

  if (!step) return (
    <form method="post" className={s.form} autoComplete="off" onSubmit={send} aria-label="Email me a sign-in code" data-testid="email-code-request">
      <div className={s.field}>
        <label className={s.label} htmlFor="code-address">E-mail address</label>
        <input className={s.input} id="code-address" name="address" type="email" autoComplete="username" required maxLength={254} />
      </div>
      <div className={s.row}>
        <Submit busy={busy}>{busy ? "Sending…" : "Send me a code"}</Submit>
        <button type="button" className={s.linkButton} onClick={onCancel}>Cancel</button>
      </div>
      <p role="alert" className={`${s.result} ${s.resultError}`}>{error ?? ""}</p>
    </form>
  );
  return (
    <form method="post" className={s.form} autoComplete="off" onSubmit={verify} aria-label="Enter your sign-in code" data-testid="email-code-verify">
      <p role="status" className={`${s.result} ${s.resultOk}`} data-testid="email-code-sent">{step.note}</p>
      <div className={s.field}>
        <label className={s.label} htmlFor="code-value">6-digit sign-in code</label>
        <input className={s.input} id="code-value" name="code" required inputMode="numeric" pattern="[0-9 ]{6,7}" maxLength={7} autoComplete="one-time-code" aria-describedby="code-hint" />
        <span className={s.hint} id="code-hint">Sent to <span className={s.mono}>{step.email}</span>. Check your spam folder if it does not arrive.</span>
      </div>
      <div className={s.row}>
        <Submit busy={busy}>{busy ? "Checking…" : "Continue"}</Submit>
        <button type="button" className={s.linkButton} onClick={() => { setStep(null); setError(null); }}>Use another address or get a new code</button>
      </div>
      <p role="alert" className={`${s.result} ${s.resultError}`}>{error ?? ""}</p>
    </form>
  );
}

/**
 * After Google: the provider's redirect is a cross-site navigation, which never carries the SameSite=Strict session
 * cookie, so this page (served without one) moves on with a same-site navigation that does.
 */
export function ContinueToControl() {
  useEffect(() => { window.location.replace("/control/home"); }, []);
  return <p><a href="/control/home">Continue to Clearline Control</a></p>;
}
