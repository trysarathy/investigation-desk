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
  return { closed, headline, counts, unexplained, ruleSet: { postingRulesVersion: m.postingRules.version, postingRulesSigned: m.postingRules.signed } };
}

/** The certificate block at the top of the month-end pack, as plain lines (the PDF draws them; tests read them). */
export function certificateLines(v: CertificateVerdict, max = 20): string[] {
  const c = v.counts;
  const out = [
    v.headline,
    `Payments ${c.payments}: matched by the system ${c.matchedBySystem} · decided by a person ${c.decidedByPerson} · not decided ${c.undecided}. Open exceptions ${c.openExceptions}. Pack checks ${c.checks - c.checksFailed} of ${c.checks} agree.`,
    `Posting rules ${v.ruleSet.postingRulesVersion}${v.ruleSet.postingRulesSigned ? " (signed)" : " (not signed: journals are drafts)"}. Nothing is posted to a ledger by this certificate.`,
  ];
  if (v.unexplained.length) {
    out.push("Still unexplained:");
    for (const u of v.unexplained.slice(0, max)) out.push(`- ${u.kind === "check" ? "Check" : u.kind === "exception" ? "Exception" : "Payment"} ${u.id}: ${u.why}`);
    if (v.unexplained.length > max) out.push(`- and ${v.unexplained.length - max} more, listed in the sections below.`);
  }
  return out;
}
