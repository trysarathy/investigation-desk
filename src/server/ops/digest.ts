/**
 * feat/ops-alerts: the founder's DAILY DIGEST e-mail. A free stand-in for a paid error tracker or log drain: once a day
 * (vercel.json cron -> /api/control/cron/ops-digest) it reads counts since the last digest through the jobs login
 * (ops_digest, drizzle/0105) and sends one plain-text e-mail through the app's existing e-mail sender to
 * CLEARLINE_ALERT_EMAIL_TO. It is sent every day, also when nothing went wrong ("all clear"): a digest that stops
 * arriving means the cron or the e-mail is broken.
 *
 * Counts only: event names, error types and codes, never a message, an organisation, a person, an address or an
 * amount. The platform console's health page (/control/platform/health) shows the details.
 */
import { sql } from "drizzle-orm";
import type { EmailSender } from "../email/sender";

export interface ErrorKind { event: string; type: string; code: string | null; count: number; last_at: string }
export interface OpsCounts {
  since: string;
  errors: number;
  errors_by_kind: ErrorKind[];
  chain_jobs_failed: number;
  chain_jobs_queued: number;
  chain_jobs_running: number;
  chain_jobs_oldest_queued_seconds: number;
  xero_drafts_failed: number;
  cron: Record<string, { at: string; ok: boolean; processed: number; failed: number }>;
  cron_failures: number;
}

const EMAIL = /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/;

/** CLEARLINE_ALERT_EMAIL_TO as a list; an invalid address refuses the whole setting (nothing is half-sent). */
export function digestRecipients(env: Record<string, string | undefined> = process.env): string[] {
  const to = (env.CLEARLINE_ALERT_EMAIL_TO ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!to.every((a) => EMAIL.test(a))) throw new Error("CLEARLINE_ALERT_EMAIL_TO must be a comma-separated list of e-mail addresses");
  return to;
}

/** A queued chain check older than this, or a chain-check cron not seen for this long, counts as a problem. */
const STUCK_SECONDS = 30 * 60;

/** The problems worth a line in the subject, in order. Empty: all clear. */
export function digestProblems(c: OpsCounts, now: Date): string[] {
  const p: string[] = [];
  if (c.errors > 0) p.push(`${c.errors} server error${c.errors === 1 ? "" : "s"}`);
  if (c.chain_jobs_failed > 0) p.push(`${c.chain_jobs_failed} failed chain check${c.chain_jobs_failed === 1 ? "" : "s"}`);
  if (c.xero_drafts_failed > 0) p.push(`${c.xero_drafts_failed} failed Xero posting${c.xero_drafts_failed === 1 ? "" : "s"}`);
  if (c.cron_failures > 0) p.push(`${c.cron_failures} failed cron pass${c.cron_failures === 1 ? "" : "es"}`);
  if (c.chain_jobs_oldest_queued_seconds > STUCK_SECONDS) p.push("chain checks waiting over 30 minutes");
  const last = c.cron.chain_checks?.at ? new Date(c.cron.chain_checks.at) : null;
  if (!last || now.getTime() - last.getTime() > STUCK_SECONDS * 1000) p.push(last ? "the chain-check cron has stopped" : "no chain-check cron run recorded");
  return p;
}

const when = (iso: string | undefined | null) => (iso ? new Date(iso).toISOString().replace("T", " ").slice(0, 16) + " UTC" : "never");

export function digestEmail(c: OpsCounts, now: Date, origin = "https://app.clearlineconnect.org"): { subject: string; text: string } {
  const problems = digestProblems(c, now);
  const subject = problems.length ? `Clearline daily: ${problems.join(", ")}` : "Clearline daily: all clear";
  const lines = [
    `Clearline production, ${when(c.since)} to ${when(now.toISOString())}.`,
    "",
    problems.length ? `Needs a look: ${problems.join("; ")}.` : "Nothing failed.",
    "",
    `Server errors: ${c.errors}`,
    ...c.errors_by_kind.map((k) => `  ${k.count} x ${k.event} ${k.type}${k.code ? ` (${k.code})` : ""}, last ${when(k.last_at)}`),
    `Chain checks failed: ${c.chain_jobs_failed}; waiting now: ${c.chain_jobs_queued} queued, ${c.chain_jobs_running} running`,
    `Xero postings failed: ${c.xero_drafts_failed}`,
    `Last chain-check cron: ${when(c.cron.chain_checks?.at)}${c.cron.chain_checks ? (c.cron.chain_checks.ok ? " (ok)" : " (FAILED)") : ""}`,
    `Cron passes that failed: ${c.cron_failures}`,
    "",
    `Details: ${origin}/control/platform/health`,
    "This e-mail has counts only: no customer data.",
  ];
  return { subject: subject.slice(0, 200), text: lines.join("\n") };
}

type Queue = { execute: (q: ReturnType<typeof sql>) => Promise<{ rows: unknown[] }> };

/** One digest: counts since the previous digest (or 24 hours), one e-mail per recipient, the run recorded. */
export async function runOpsDigest(o: { queue: Queue; sender: EmailSender; to: string[]; now?: Date; origin?: string }): Promise<{ sent: number; problems: string[] }> {
  const now = o.now ?? new Date();
  const prev = (await o.queue.execute(sql`select ops_digest(${now}) -> 'cron' -> 'ops_digest' ->> 'at' as at`)).rows[0] as { at: string | null } | undefined;
  const since = prev?.at ? new Date(prev.at) : new Date(now.getTime() - 24 * 3600_000);
  const counts = ((await o.queue.execute(sql`select ops_digest(${since}) as d`)).rows[0] as { d: OpsCounts }).d;
  const m = digestEmail(counts, now, o.origin);
  let sent = 0;
  try {
    for (const to of o.to) { await o.sender.send({ to, ...m, kind: "ops_digest" }); sent++; }
    await o.queue.execute(sql`select ops_record_cron_run('ops_digest', true, ${sent}, 0)`);
  } catch (e) {
    await o.queue.execute(sql`select ops_record_cron_run('ops_digest', false, ${sent}, 1)`).catch(() => undefined);
    throw e;
  }
  return { sent, problems: digestProblems(counts, now) };
}
