/**
 * v4 M3b Settings: the tabs, and the "who may do what" table. Pure. Every tick is read from the server's own permission
 * matrix (`can`), never typed by hand, so the table cannot promise something the server refuses.
 */
import { can, ROLE_LABELS, type AppRole, type Permission } from "./authz";

export const SETTINGS_TABS = ["org", "members", "entities", "rules", "rates", "depths", "data", "audit"] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];
export const SETTINGS_TAB_LABEL: Record<SettingsTab, string> = {
  org: "Organisation", members: "Members & roles", entities: "Entities", rules: "Matching rules", rates: "Exchange rates", depths: "Confirmation depths", data: "Data retention", audit: "Audit log",
};
/** The audit log is an Admin's (the server call refuses anyone else), so only an Admin is offered the tab. */
export const settingsTabsFor = (role: AppRole): SettingsTab[] => SETTINGS_TABS.filter((t) => t !== "audit" || can(role, "manage_members"));
/** An unknown tab, or one this role may not open, shows Organisation. */
export const settingsTab = (v: string | null | undefined, role: AppRole): SettingsTab => settingsTabsFor(role).find((t) => t === v) ?? "org";

export const MERCHANT_ROLES = ["admin", "finance", "payment_ops", "approver", "viewer", "auditor"] as const satisfies readonly AppRole[];
const DUTIES: readonly [string, Permission][] = [
  ["See payments, matches, exceptions and reports", "read"],
  ["Upload files", "merchant_upload"],
  ["Run a reconciliation", "merchant_reconcile"],
  ["Work an exception and propose how to resolve it", "merchant_investigate"],
  ["Propose an exchange rate", "merchant_investigate"],
  ["Propose a write-off", "propose_writeoff"],
  ["Approve or reject what another person proposed", "decide_approval"],
  ["Export evidence packs and journal files", "merchant_export"],
  ["Ask for a month to be locked", "period_close_request"],
  ["Lock a month another person asked for", "period_close_approve"],
  ["Change matching rules", "manage_policy"],
  ["Manage members", "manage_members"],
  ["Connect the accounting system", "ledger_connect"],
  ["Download evidence for a granted period only", "audit_download"],
];
export interface DutyRow { duty: string; roles: { role: AppRole; label: string; allowed: boolean }[] }
export const dutyRows = (): DutyRow[] => DUTIES.map(([duty, p]) => ({ duty, roles: MERCHANT_ROLES.map((role) => ({ role, label: ROLE_LABELS[role], allowed: can(role, p) })) }));

export const LEDGER_LABEL: Record<string, string> = { xero: "Xero", quickbooks: "QuickBooks Online", none: "None" };
/** 480 → "GMT+8", 330 → "GMT+5:30": the fixed offset Clearline cuts the merchant's day at. */
export function gmtOffset(minutes: number): string {
  if (minutes === 0) return "GMT";
  const a = Math.abs(minutes);
  return `GMT${minutes < 0 ? "-" : "+"}${Math.floor(a / 60)}${a % 60 ? `:${String(a % 60).padStart(2, "0")}` : ""}`;
}

/** Who did it, in words: a member's name; "Clearline" for the server's own work; a former or outside person by id. */
export function auditActor(e: { actorUserId: string | null; source: string }, names: ReadonlyMap<string, string>): string {
  if (!e.actorUserId) return `Clearline (${e.source})`;
  return names.get(e.actorUserId) ?? `Not a member (${e.actorUserId})`;
}

/** One audit event as the CSV export reads it: the screen's fields plus the hash chain (ids only, never summaries or details). */
export interface AuditCsvEvent {
  seq: number; at: string; actorUserId: string | null; source: string; action: string; entityType: string | null; entityId: string | null;
  chainIndex: number | null; prevHash: string | null; hash: string | null; hashAlg: string | null;
}
export const AUDIT_CSV_HEADER = ["seq", "at_utc", "actor", "actor_user_id", "source", "action", "subject_type", "subject_id", "chain_index", "prev_hash", "hash", "hash_alg"] as const;
/** v4 M3b Settings > Audit log "Export CSV": the header, then one row per event in the order given (newest first). */
export function auditCsvRows(events: readonly AuditCsvEvent[], names: ReadonlyMap<string, string>): (string | number)[][] {
  return [[...AUDIT_CSV_HEADER], ...events.map((e) => [e.seq, e.at, auditActor(e, names), e.actorUserId ?? "", e.source, e.action, e.entityType ?? "", e.entityId ?? "",
    e.chainIndex ?? "", e.prevHash ?? "", e.hash ?? "", e.hashAlg ?? ""])];
}
