/**
 * v3 (docs/DECISIONS.md B6): apply issuer freeze reads to match records. Pure. It only ever LOWERS a decision:
 *  - the order's deposit address is frozen on the transfer's token  → exception (Treasury), M1.identity.issuer_frozen_deposit
 *  - the transfer's sender is frozen on that token                  → at least review, M1.identity.issuer_frozen_sender
 *  - a freeze read for either was attempted and failed ("unknown")  → at least review, M1.identity.issuer_freeze_unknown
 * A hit that is no stricter than the record's decision leaves the decision as it is, but is still added to its history.
 * No facts (absent or empty) changes nothing, so runs without the check behave exactly as before.
 */
import { normAddress } from "./config";
import type { RuleId } from "./rules";
import type { Attention, Decision, ExceptionItem, HistoryEntry, IssuerFreezeFact, MatchRecord } from "./types";

const RANK: Record<Decision, number> = { matched: 0, matched_with_difference: 1, suggested_for_review: 2, exception: 3 };

interface Hit { decision: Decision; ruleId: RuleId; attention: Attention; freezeUnread?: string[] }

const key = (network: string, contract: string, address: string) => `${network}|${normAddress(network, contract)}|${normAddress(network, address)}`;

export function applyIssuerFreezes(records: MatchRecord[], facts: readonly IssuerFreezeFact[] | undefined, exceptions: ExceptionItem[]): void {
  if (!facts?.length) return;
  const byKey = new Map<string, IssuerFreezeFact>();
  for (const f of facts) {
    const k = key(f.network, f.tokenContract, f.address);
    const prev = byKey.get(k);
    // frozen beats unknown beats not_frozen when the same address was read twice
    const order = { frozen: 2, unknown: 1, not_frozen: 0 } as const;
    if (!prev || order[f.status] > order[prev.status]) byKey.set(k, f);
  }
  for (const rec of records) {
    let worst: Hit | undefined;
    const consider = (h: Hit) => { if (!worst || RANK[h.decision] > RANK[worst.decision]) worst = h; };
    const unread: { role: "deposit" | "sending"; address: string }[] = [];
    for (const t of rec.chain.transfers) {
      const dep = byKey.get(key(t.network, t.tokenContract, t.to));
      const snd = byKey.get(key(t.network, t.tokenContract, t.from));
      if (dep?.status === "frozen") consider({ decision: "exception", ruleId: "M1.identity.issuer_frozen_deposit", attention: {
        owner: "Treasury", reason: `The token issuer has frozen the deposit address ${t.to} (checked ${dep.checkedAt}). Funds there cannot be moved.`,
        nextStep: "Contact the payment provider about the frozen address before treating this payment as received." } });
      if (snd?.status === "frozen") consider({ decision: "suggested_for_review", ruleId: "M1.identity.issuer_frozen_sender", attention: {
        owner: "Treasury", reason: `The token issuer has frozen the sending address ${t.from} (checked ${snd.checkedAt}).`,
        nextStep: "Review with compliance before closing this payment." } });
      if (dep?.status === "unknown") unread.push({ role: "deposit", address: t.to });
      if (snd?.status === "unknown") unread.push({ role: "sending", address: t.from });
    }
    // B275: name the addresses whose freeze read failed (once each), so the alert and the history say which one
    if (unread.length) {
      const seen = new Set<string>();
      const named = unread.filter((u) => { const k = `${u.role}|${u.address}`; if (seen.has(k)) return false; seen.add(k); return true; });
      const words = named.map((u) => `the ${u.role} address ${u.address}`).join(" and ");
      consider({ decision: "suggested_for_review", ruleId: "M1.identity.issuer_freeze_unknown", freezeUnread: [...new Set(named.map((u) => u.address))], attention: {
        owner: "Treasury", reason: `The issuer freeze check could not be read for ${words}. That is not the same as 'not frozen'.`,
        nextStep: "Re-run the chain check, or check the address with the issuer before closing." } });
    }
    if (!worst) continue;
    const h: Hit = worst;
    const entry: HistoryEntry = { step: 1, ruleId: h.ruleId, outcome: "fail", detail: `${h.attention.reason} Decision: ${h.decision}.`, ...(h.freezeUnread ? { freezeUnread: h.freezeUnread } : {}) };
    // already as strict or stricter for another reason: the decision stays, but the freeze is still on the record
    // (a frozen deposit address must never be invisible behind an unrelated exception)
    if (RANK[h.decision] <= RANK[rec.explanation.decision]) { rec.explanation = { ...rec.explanation, history: [...rec.explanation.history, entry] }; continue; }
    rec.explanation = { ...rec.explanation, decision: h.decision, decidingStep: 1, ruleId: h.ruleId, history: [...rec.explanation.history, entry] };
    rec.attention = h.attention;
    if (h.decision === "exception") exceptions.push({ id: `EX-${rec.orderId}`, step: 1, ruleId: h.ruleId, orderId: rec.orderId, ...h.attention });
  }
}
