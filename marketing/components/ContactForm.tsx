"use client";
import { useState, type FormEvent } from "react";
import { EMAIL, FORM_ENABLED, FORMSPREE_ID as id, mailto } from "@/lib/site";

export function EmailPanel() {
  return (
    <div className="p3-card">
      <p className="p3-label">Email the founder</p>
      <p className="p3-big"><a className="p3-link" href={mailto("Clearline: what we would need")}>{EMAIL}</a></p>
      <p className="p3-small">Describe the workflow in a few sentences: what breaks, who owns it, what you use today. Do not attach payment records, beneficiary details, statements or credentials.</p>
      <p className="p3-small">There is no web form on this site yet, so nothing is collected here.</p>
    </div>
  );
}

export default function ContactForm() {
  const [state, setState] = useState<"idle" | "sending" | "sent" | "failed">("idle");
  const [error, setError] = useState("");
  if (!FORM_ENABLED) return <EmailPanel />;
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget; const data = new FormData(form);
    if (String(data.get("_gotcha") || "").trim()) return;
    setState("sending"); setError("");
    try {
      const response = await fetch("https://formspree.io/f/" + id, { method: "POST", headers: { Accept: "application/json" }, body: data });
      if (!response.ok) throw new Error("Your message was not sent. Please email " + EMAIL + " instead.");
      setState("sent"); form.reset();
    } catch (ex) { setState("failed"); setError(ex instanceof Error ? ex.message : "Message not sent."); }
  }
  if (state === "sent") return <div className="p3-status" role="status"><b>Message sent.</b> Thank you. The founder replies by email.</div>;
  return (
    <form onSubmit={submit} className="p3-form p3-card" aria-label="Contact the founder">
      <p className="p3-small">Do not include payment records, beneficiary details, statements or credentials.</p>
      <label className="p3-field">Name<input name="name" required maxLength={120} autoComplete="name" /></label>
      <label className="p3-field">Work email<input name="email" required type="email" maxLength={180} autoComplete="email" /></label>
      <label className="p3-field">Company<input name="company" maxLength={140} autoComplete="organization" /></label>
      <label className="p3-field">Which workflow is hardest today?<textarea name="message" rows={4} maxLength={1500} required /></label>
      <div hidden aria-hidden="true"><input name="_gotcha" tabIndex={-1} autoComplete="off" /></div>
      {state === "failed" && <div className="p3-status is-error" role="alert">{error}</div>}
      <button disabled={state === "sending"} type="submit" className="v3-btn v3-btn-amber">{state === "sending" ? "Sending…" : "Send"}</button>
    </form>
  );
}
