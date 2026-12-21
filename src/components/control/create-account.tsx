"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import s from "./control.module.css";
import p from "./passwordless.module.css";
import { Submit, useReady } from "./forms";

/**
 * v1/self-serve part A: the "Create your account" form (src/app/control/sign-in/create-account). Every field is checked
 * again on the server (src/server/self-signup/signup.ts); the answers shown for an e-mail address are the server's,
 * which are the same whether or not the address already has an account. Nothing is created until the e-mailed code
 * is entered (or Google returns a verified address).
 */
type Method = "google" | "code" | "password";
export interface CreateAccountProps {
  methods: { google: boolean; emailCode: boolean; password: boolean };
  countries: { value: string; label: string }[];
  timeZones: string[];
  currencies: readonly string[];
  terms: { text: string; termsPath: string; privacyPath: string };
  turnstileSiteKey: string | null;
  googleError: string | null;
  signInPath: string;
}

const GENERIC_CODE = "That code did not work. It may be wrong, expired or already used. After 3 wrong tries, start again to get a new code.";
const UNREACHABLE = "The server could not be reached. Check your connection and try again.";

async function postJson(url: string, body: unknown): Promise<{ ok: boolean; status: number; data: Record<string, unknown> | null }> {
  const res = await fetch(url, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { ok: res.ok, status: res.status, data: (await res.json().catch(() => null)) as Record<string, unknown> | null };
}
const messageOf = (d: Record<string, unknown> | null) => (d?.error as { message?: string } | undefined)?.message ?? (typeof d?.message === "string" ? d.message : null);
const fieldsOf = (d: Record<string, unknown> | null): Record<string, string> => {
  const f = (d?.fields ?? (d?.error as { fields?: unknown } | undefined)?.fields) as Record<string, unknown> | undefined;
  return f && typeof f === "object" ? Object.fromEntries(Object.entries(f).filter(([, v]) => typeof v === "string")) as Record<string, string> : {};
};

/** The acceptance sentence, word for word, with "Terms" and "Privacy Policy" as links (opening in a new tab). */
function TermsSentence({ text, termsPath, privacyPath }: CreateAccountProps["terms"]): ReactNode {
  const out: ReactNode[] = [];
  let rest = text;
  for (const [word, href] of [["Terms", termsPath], ["Privacy Policy", privacyPath]] as const) {
    const i = rest.indexOf(word);
    if (i < 0) continue;
    out.push(rest.slice(0, i), <a key={word} href={href} target="_blank" rel="noopener" aria-describedby="terms-new-tab">{word}</a>);
    rest = rest.slice(i + word.length);
  }
  out.push(rest);
  return <>{out}</>;
}

declare global {
  interface Window { turnstile?: { render: (el: HTMLElement, o: Record<string, unknown>) => string; reset: (id?: string) => void; remove: (id: string) => void } }
}

/** Cloudflare Turnstile (only when the deployment has it on; the page loads Cloudflare's script with its nonce). */
function useTurnstile(siteKey: string | null) {
  const box = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!siteKey) return;
    let tries = 0;
    const t = window.setInterval(() => {
      if (window.turnstile && box.current && !widget.current) {
        window.clearInterval(t);
        widget.current = window.turnstile.render(box.current, {
          sitekey: siteKey, action: "sign-up", theme: "auto",
          callback: (v: string) => { setToken(v); setFailed(false); },
          "expired-callback": () => setToken(null),
          "error-callback": () => { setToken(null); setFailed(true); },
        });
      } else if (++tries > 100) { window.clearInterval(t); setFailed(true); }
    }, 100);
    return () => { window.clearInterval(t); if (widget.current && window.turnstile) window.turnstile.remove(widget.current); widget.current = null; };
  }, [siteKey]);
  // a token works once: after every attempt the widget is reset for the next one
  const reset = useCallback(() => { setToken(null); if (widget.current && window.turnstile) window.turnstile.reset(widget.current); }, []);
  return { box, token, failed, reset };
}

export function CreateAccountForm(props: CreateAccountProps) {
  const { methods, countries, timeZones, currencies, terms, turnstileSiteKey, googleError, signInPath } = props;
  const available: Method[] = [...(methods.emailCode ? ["code" as const] : []), ...(methods.password ? ["password" as const] : []), ...(methods.google ? ["google" as const] : [])];
  const [method, setMethod] = useState<Method>(available[0] ?? "code");
  const [timezone, setTimezone] = useState("");
  const ready = useReady();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(googleError);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [sent, setSent] = useState<{ email: string; note: string } | null>(null);
  const ts = useTurnstile(turnstileSiteKey);

  // the browser's own time zone, when it is one of the choices
  useEffect(() => {
    try { const tz = Intl.DateTimeFormat().resolvedOptions().timeZone; if (tz && timeZones.includes(tz)) setTimezone(tz); } catch { /* keep the choice empty */ }
  }, [timeZones]);

  async function onSubmit(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    const f = new FormData(ev.currentTarget);
    const body: Record<string, unknown> = {
      method,
      name: String(f.get("name") ?? ""), company: String(f.get("company") ?? ""),
      country: String(f.get("country") ?? ""), timezone: String(f.get("timezone") ?? ""), currency: String(f.get("currency") ?? ""),
      terms: f.get("terms") === "on",
    };
    if (method !== "google") body.email = String(f.get("email") ?? "");
    if (method === "password") body.password = String(f.get("password") ?? "");
    if (turnstileSiteKey) {
      if (!ts.token) { setError("Complete the check that you are a person, then try again."); return; }
      body.turnstileToken = ts.token;
    }
    setBusy(true); setError(null); setFields({});
    try {
      const r = await postJson("/api/auth/clearline/create-account/start", body);
      ts.reset();
      if (!r.ok) {
        setFields(fieldsOf(r.data));
        setError(r.status === 429 ? (messageOf(r.data) ?? "Too many attempts. Try again later.") : (messageOf(r.data) ?? "Your account could not be created. Check the form and try again."));
        setBusy(false);
        return;
      }
      if (method === "google") {
        const g = await postJson("/api/auth/sign-in/social", {});
        const url = typeof g.data?.url === "string" ? g.data.url : null;
        // the only place this page leaves Clearline: a top-level navigation to Google's account chooser
        if (g.ok && url && url.startsWith("https://accounts.google.com/")) { window.location.assign(url); return; }
        setError(g.status === 429 ? "Too many attempts. Wait a few minutes, then try again." : "Google is not available right now. Try again, or choose another way.");
      } else {
        setSent({ email: String(body.email), note: messageOf(r.data) ?? "Check your e-mail for a 6-digit code." });
      }
    } catch { setError(UNREACHABLE); }
    setBusy(false);
  }

  async function onVerify(ev: FormEvent<HTMLFormElement>) {
    ev.preventDefault();
    const code = String(new FormData(ev.currentTarget).get("code") ?? "").replace(/\s/g, "");
    setBusy(true); setError(null);
    try {
      const r = await postJson("/api/auth/clearline/create-account/verify", { code });
      const to = typeof r.data?.redirect === "string" && r.data.redirect.startsWith("/control/") ? r.data.redirect : "/control/home";
      if (r.ok) { window.location.assign(to); return; }
      setError(r.status === 429 ? (messageOf(r.data) ?? "Too many attempts. Wait a few minutes, then try again.") : (messageOf(r.data) ?? GENERIC_CODE));
    } catch { setError(UNREACHABLE); }
    setBusy(false);
  }

  if (sent) return (
    <form method="post" className={s.form} autoComplete="off" onSubmit={onVerify} aria-label="Enter your sign-up code" data-testid="sign-up-verify">
      <p role="status" className={`${s.result} ${s.resultOk}`} data-testid="sign-up-sent">{sent.note}</p>
      <div className={s.field}>
        <label className={s.label} htmlFor="signup-code">6-digit code</label>
        <input className={s.input} id="signup-code" name="code" required inputMode="numeric" pattern="[0-9 ]{6,7}" maxLength={7} autoComplete="one-time-code" aria-describedby="signup-code-hint" />
        <span className={s.hint} id="signup-code-hint">Sent to <span className={s.mono}>{sent.email}</span>. Check your spam folder if it does not arrive. If you already have an account, we e-mailed you how to sign in instead.</span>
      </div>
      <div className={s.row}>
        <Submit busy={busy}>{busy ? "Creating your account…" : "Create my account"}</Submit>
        <button type="button" className={s.linkButton} onClick={() => { setSent(null); setError(null); }}>Start again</button>
      </div>
      <p role="alert" className={`${s.result} ${s.resultError}`} data-testid="sign-up-error">{error ?? ""}</p>
    </form>
  );

  const err = (k: string) => fields[k] ? <span className={`${s.result} ${s.resultError}`} id={`signup-${k}-error`}>{fields[k]}</span> : null;
  const aria = (k: string, hint?: string) => ({ "aria-invalid": fields[k] ? true : undefined, "aria-describedby": [hint, fields[k] ? `signup-${k}-error` : null].filter(Boolean).join(" ") || undefined });
  const label: Record<Method, string> = { code: "With a code e-mailed to me", password: "With a password", google: "With my Google account" };

  return (
    <form method="post" className={s.form} onSubmit={onSubmit} aria-label="Create your workspace" data-testid="sign-up-form" noValidate={false}>
      <p role="alert" className={`${s.result} ${s.resultError}`} data-testid="sign-up-error">{error ?? ""}</p>
      <div className={s.field}>
        <label className={s.label} htmlFor="signup-name">Your name</label>
        <input className={s.input} id="signup-name" name="name" required maxLength={200} autoComplete="name" {...aria("name")} />
        {err("name")}
      </div>
      <div className={s.field}>
        <label className={s.label} htmlFor="signup-company">Company</label>
        <input className={s.input} id="signup-company" name="company" required maxLength={200} autoComplete="organization" {...aria("company", "signup-company-hint")} />
        <span className={s.hint} id="signup-company-hint">Your organisation in Clearline gets this name.</span>
        {err("company")}
      </div>
      <div className={s.field}>
        <label className={s.label} htmlFor="signup-country">Country</label>
        <select className={s.select} id="signup-country" name="country" required defaultValue="" autoComplete="country" {...aria("country")}>
          <option value="" disabled>Choose a country</option>
          {countries.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </select>
        {err("country")}
      </div>
      <div className={s.field}>
        <label className={s.label} htmlFor="signup-timezone">Time zone</label>
        <select className={s.select} id="signup-timezone" name="timezone" required value={timezone} onChange={(e) => setTimezone(e.target.value)} {...aria("timezone", "signup-timezone-hint")}>
          <option value="" disabled>Choose a time zone</option>
          {timeZones.map((z) => <option key={z} value={z}>{z.replace(/_/g, " ")}</option>)}
        </select>
        <span className={s.hint} id="signup-timezone-hint">Filled in from this device where possible. Used for dates and the month end.</span>
        {err("timezone")}
      </div>
      <div className={s.field}>
        <label className={s.label} htmlFor="signup-currency">Base currency</label>
        <select className={s.select} id="signup-currency" name="currency" required defaultValue="" {...aria("currency", "signup-currency-hint")}>
          <option value="" disabled>Choose a currency</option>
          {currencies.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <span className={s.hint} id="signup-currency-hint">The currency your books are kept in. Clearline supports SGD, USD and AED for now.</span>
        {err("currency")}
      </div>

      {available.length > 1 ? (
        <fieldset className={s.fieldset}>
          <legend>How you will sign in</legend>
          {available.map((m) => (
            <label key={m} className={s.check}>
              <input type="radio" name="method" value={m} checked={method === m} disabled={!ready} onChange={() => { setMethod(m); setFields({}); }} data-testid={`sign-up-method-${m}`} />
              <span>{label[m]}</span>
            </label>
          ))}
        </fieldset>
      ) : null}

      {method !== "google" ? (
        <div className={s.field}>
          <label className={s.label} htmlFor="signup-email">Work e-mail address</label>
          <input className={s.input} id="signup-email" name="email" type="email" required maxLength={254} autoComplete="email" {...aria("email", "signup-email-hint")} />
          <span className={s.hint} id="signup-email-hint">We e-mail you a 6-digit code to confirm it before anything is created.</span>
          {err("email")}
        </div>
      ) : (
        <p className={s.hint}>Google must have verified the address of the account you choose.</p>
      )}
      {method === "password" ? (
        <div className={s.field}>
          <label className={s.label} htmlFor="signup-password">Password</label>
          <input className={s.input} id="signup-password" name="password" type="password" required minLength={12} maxLength={128} autoComplete="new-password" {...aria("password", "signup-password-hint")} />
          <span className={s.hint} id="signup-password-hint">At least 12 characters.</span>
          {err("password")}
        </div>
      ) : null}

      <div className={s.field}>
        <label className={s.check}>
          <input type="checkbox" name="terms" required {...aria("terms")} data-testid="sign-up-terms" />
          <span><TermsSentence {...terms} /></span>
        </label>
        <span className="sr-only" id="terms-new-tab">Opens in a new tab.</span>
        {err("terms")}
      </div>

      {turnstileSiteKey ? (
        <div className={s.field}>
          <div ref={ts.box} data-testid="turnstile" />
          {ts.failed ? <span className={`${s.result} ${s.resultError}`}>The check that you are a person could not load. Reload the page to try again.</span> : null}
        </div>
      ) : null}

      <div className={p.methods}>
        <Submit busy={busy || !ready}>{busy ? "One moment…" : method === "google" ? "Continue with Google" : method === "password" ? "Create account" : "Email me a code"}</Submit>
      </div>
      <p className={s.hint}>Already have an account? <a href={signInPath}>Sign in</a></p>
    </form>
  );
}
