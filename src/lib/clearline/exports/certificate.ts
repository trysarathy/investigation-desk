/**
 * v3 Step 9 (master prompt §3 WOW 5): the "Month closed" certificate's verdict, computed from the month-end pack's own
 * model and checks, never typed. A month is certified closed only when nothing is unexplained: no open exception, every
 * cross-section check agrees, and no payment is left without a decision. Otherwise the certificate says "Not closed"
 * and lists exactly what is still open, so it can never be forwarded as a clean close by mistake. Pure.
 */
import type { MonthEndPackModel, PackCheck } from "./month-end-pack";

export interface CertificateCounts { payments: number; matchedBySystem: number; decidedByPerson: number; undecided: number; openExceptions: number; checks: number; checksFailed: number }
export interface CertificateVerdict {
  closed: boolean; headline: string; counts: CertificateCounts;
  unexplained: { kind: "exception" | "check" | "payment"; id: string; why: string }[];
  ruleSet: { postingRulesVersion: string; postingRulesSigned: boolean };
  /** Sources loaded for the entity with their last load (UTC); empty when the pack has none recorded. */
  sources: { fileType: string; files: number; lastLoadedAt: string }[];
  /** Chain checks run in the month (UTC), by purpose and outcome; empty when none were run. */
  chainChecks: { purpose: string; status: string; count: number }[];
}

/** The engine closed these itself (`matched_with_difference` only within policy; its difference is in the pack). */
const BY_SYSTEM = new Set(["matched", "matched_with_difference"]);

const monthName = (ym: string) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1, 1)).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

export function certificateVerdict(m: MonthEndPackModel, checks: readonly PackCheck[]): CertificateVerdict {
  const unexplained: CertificateVerdict["unexplained"] = [];
  for (const e of m.exceptions) unexplained.push({ kind: "exception", id: e.id, why: `${e.reason} Owner: ${e.owner || e.ownerRole}.` });
  for (const c of checks) if (!c.agrees) unexplained.push({ kind: "check", id: c.id, why: `${c.description}: ${c.left} vs ${c.right}.` });
  let bySystem = 0, byPerson = 0, undecided = 0;
  for (const p of m.evidence) {
    if (BY_SYSTEM.has(p.decision)) bySystem++;
    // an exception no longer open was resolved by a person (four-eyes, in the audit trail)
    else if (p.decision === "exception" && !m.exceptions.some((e) => e.orderId === p.orderId)) byPerson++;
    // suggested for review, or an exception still open: conservative, it blocks the certificate
    else { undecided++; if (!m.exceptions.some((e) => e.orderId === p.orderId)) unexplained.push({ kind: "payment", id: p.orderId, why: `No decision yet (${p.decision.replace(/_/g, " ")}).` }); }
  }
  const counts: CertificateCounts = { payments: m.evidence.length, matchedBySystem: bySystem, decidedByPerson: byPerson, undecided, openExceptions: m.exceptions.length, checks: checks.length, checksFailed: checks.filter((c) => !c.agrees).length };
  const closed = unexplained.length === 0;
  const when = monthName(m.month);
  const headline = closed
    ? `${when} closed for ${m.entity.name}: ${counts.payments} payment${counts.payments === 1 ? "" : "s"}, unexplained 0.`
    : `${when} is not closed for ${m.entity.name}: ${unexplained.length} item${unexplained.length === 1 ? "" : "s"} still unexplained.`;
  return { closed, headline, counts, unexplained, ruleSet: { postingRulesVersion: m.postingRules.version, postingRulesSigned: m.postingRules.signed }, sources: [...(m.sources ?? [])], chainChecks: [...(m.chainChecks ?? [])] };
}

/** The certificate block at the top of the month-end pack, as plain lines (the PDF draws them; tests read them). */
export function certificateLines(v: CertificateVerdict, max = 20): string[] {
  const c = v.counts;
  const out = [
    v.headline,
    `Payments ${c.payments}: matched by the system ${c.matchedBySystem} · decided by a person ${c.decidedByPerson} · not decided ${c.undecided}. Open exceptions ${c.openExceptions}. Pack checks ${c.checks - c.checksFailed} of ${c.checks} agree.`,
    `Posting rules ${v.ruleSet.postingRulesVersion}${v.ruleSet.postingRulesSigned ? " (signed)" : " (not signed: journals are drafts)"}. Nothing is posted to a ledger by this certificate.`,
  ];
  out.push(v.sources.length
    ? `Sources loaded: ${v.sources.map((x) => `${x.fileType.replace(/_/g, " ")} ${x.files} file${x.files === 1 ? "" : "s"}, last ${x.lastLoadedAt.slice(0, 16).replace("T", " ")} UTC`).join(" · ")}.`
    : "Sources loaded: none recorded for this entity.");
  const purpose = (p: string) => (p === "issuer_freeze" ? "issuer freeze checks" : p === "transfers" ? "transfer reads" : `${p.replace(/_/g, " ")} checks`);
  const byPurpose = [...new Set(v.chainChecks.map((x) => x.purpose))].map((p) => {
    const xs = v.chainChecks.filter((x) => x.purpose === p);
    return `${purpose(p)} ${xs.reduce((a, x) => a + x.count, 0)} (${xs.map((x) => `${x.status.replace(/_/g, " ")} ${x.count}`).join(", ")})`;
  });
  out.push(byPurpose.length ? `Chain checks run this month: ${byPurpose.join(" · ")}.` : "Chain checks run this month: none recorded.");
  if (v.unexplained.length) {
    out.push("Still unexplained:");
    for (const u of v.unexplained.slice(0, max)) out.push(`- ${u.kind === "check" ? "Check" : u.kind === "exception" ? "Exception" : "Payment"} ${u.id}: ${u.why}`);
    if (v.unexplained.length > max) out.push(`- and ${v.unexplained.length - max} more, listed in the sections below.`);
  }
  return out;
}

/** One CSV cell: quoted when it holds a comma, quote or line break; a leading = + - @ is prefixed with ' (no formulas). */
const cell = (v: string | number | boolean) => {
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** How each payment counts on the certificate (the same rule as `certificateVerdict`). */
function paymentStatus(m: MonthEndPackModel, p: MonthEndPackModel["evidence"][number]): "matched_by_system" | "decided_by_person" | "open_exception" | "not_decided" {
  if (BY_SYSTEM.has(p.decision)) return "matched_by_system";
  const open = m.exceptions.some((e) => e.orderId === p.orderId);
  if (p.decision === "exception") return open ? "open_exception" : "decided_by_person";
  return open ? "open_exception" : "not_decided";
}

/**
 * v3 Step 9 (WOW 5, machine-readable pack): `certificate.json` (the verdict, counts, every unexplained item, the
 * rule-set state) and `payments.csv` (one row per payment with how it counts), for the signed evidence ZIP, where
 * `manifest.json` hashes them and the signature covers the manifest. Neither file carries the generation time, so the
 * same inputs give byte-identical files.
 */
export function certificateFiles(m: MonthEndPackModel, checks: readonly PackCheck[]): { certificateJson: string; paymentsCsv: string } {
  const v = certificateVerdict(m, checks);
  const certificate = {
    type: "clearline.month-certificate", v: 1, month: m.month,
    entity: { id: m.entity.id, name: m.entity.name, currency: m.entity.currency, timezone: m.entity.timezone },
    closed: v.closed, headline: v.headline, counts: v.counts, unexplained: v.unexplained,
    checks: checks.map((c) => ({ id: c.id, agrees: c.agrees })), ruleSet: v.ruleSet, sources: v.sources, chainChecks: v.chainChecks,
    note: "Nothing is posted to a ledger by this certificate. Journals are drafts until the posting rules are signed.",
  };
  const rows = [["order_id", "decision", "certificate_status", "bank_evidence", "settled", "chain_transfers", "provider_records", "evidence_path"],
    ...m.evidence.map((p) => [p.orderId, p.decision, paymentStatus(m, p), p.bankEvidence, p.settled, p.chainTransfers, p.providerRecords, p.packPath])];
  return { certificateJson: JSON.stringify(certificate, null, 2) + "\n", paymentsCsv: rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n" };
}

/**
 * v3 Step 9 (B24): the Close cockpit's "Generate certificate" links. Always offered (to roles that may export): the
 * certificate itself says "not closed" and lists what is open, so it is never hidden or disabled. `open` is the
 * cockpit's count of invoices still open or missing data; it only changes the hint, never the verdict.
 */
export function certificateLinks(entityId: string, month: string, open: number): { pdf: string; signed: string; hint: string } {
  const q = `entity=${encodeURIComponent(entityId)}&month=${encodeURIComponent(month)}`;
  return {
    pdf: `/api/control/merchant/exports/month-end?${q}&format=pdf`,
    signed: `/api/control/merchant/exports/month-end?${q}&format=signed`,
    hint: open === 0
      ? "Nothing is open in the cockpit. The certificate still checks every exception, pack check and payment before it says closed."
      : `${open.toLocaleString("en-US")} invoice${open === 1 ? " is" : "s are"} still open or missing data, so the certificate will say "not closed" and list ${open === 1 ? "it" : "them"}.`,
  };
}
