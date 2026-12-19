/**
 * Step 9 (WOW 5, "expiring auditor links"): what an Admin sees about the organisation's Auditor access on the Evidence
 * page. Pure: one row per grant, with the person, the whole months it covers, when it ends and its state in words.
 * Granting stays on the provisioning path (auditor_grants is SELECT-only for the app role, drizzle/0078); an unscoped
 * Admin ends a grant early through drizzle/0113 (`revokeAuditorGrant` in org-admin.ts, B40). This view never changes a grant.
 */

export interface AuditorGrantRecord {
  grantId: string;
  name: string;
  email: string;
  periodStart: string; // YYYY-MM-DD, first day of a month
  periodEnd: string; // YYYY-MM-DD, last day of a month
  expiresAt: string; // ISO
  revokedAt: string | null; // ISO
  createdAt: string; // ISO
}

export type AuditorAccessState = "active" | "expired" | "revoked";

export interface AuditorAccessRow {
  grantId: string;
  who: string;
  months: string; // "2026-11" or "2026-10 to 2026-11"
  state: AuditorAccessState;
  /** One sentence: "Ends in 3 days (2026-12-21 09:00 UTC)", "Ended 2026-12-01 00:00 UTC", "Revoked 2026-12-02 10:00 UTC". */
  status: string;
}

const DAY = 86_400_000;

function utc(iso: string): string {
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

export function auditorGrantState(g: Pick<AuditorGrantRecord, "expiresAt" | "revokedAt">, now: Date): AuditorAccessState {
  if (g.revokedAt) return "revoked";
  return Date.parse(g.expiresAt) <= now.getTime() ? "expired" : "active";
}

function endsIn(expiresAt: string, now: Date): string {
  const ms = Date.parse(expiresAt) - now.getTime();
  if (ms < DAY) {
    const h = Math.max(1, Math.ceil(ms / 3_600_000));
    return `Ends in ${h} hour${h === 1 ? "" : "s"}`;
  }
  const d = Math.floor(ms / DAY);
  return `Ends in ${d} day${d === 1 ? "" : "s"}`;
}

export function auditorAccessRows(grants: readonly AuditorGrantRecord[], now: Date): AuditorAccessRow[] {
  const order: Record<AuditorAccessState, number> = { active: 0, expired: 1, revoked: 2 };
  return grants
    .map((g) => {
      const state = auditorGrantState(g, now);
      const from = g.periodStart.slice(0, 7);
      const to = g.periodEnd.slice(0, 7);
      const status = state === "revoked" ? `Revoked ${utc(g.revokedAt!)}`
        : state === "expired" ? `Ended ${utc(g.expiresAt)}`
        : `${endsIn(g.expiresAt, now)} (${utc(g.expiresAt)})`;
      return { grantId: g.grantId, who: g.name && g.name !== g.email ? `${g.name} <${g.email}>` : g.email, months: from === to ? from : `${from} to ${to}`, state, status, createdAt: g.createdAt };
    })
    .sort((a, b) => order[a.state] - order[b.state] || b.createdAt.localeCompare(a.createdAt) || a.grantId.localeCompare(b.grantId))
    .map(({ createdAt: _c, ...r }) => r);
}

/** Whether a grant lets the Auditor see a given month (YYYY-MM). */
export function grantCoversMonth(g: Pick<AuditorGrantRecord, "periodStart" | "periodEnd">, month: string): boolean {
  return /^\d{4}-\d{2}$/.test(month) && g.periodStart.slice(0, 7) <= month && month <= g.periodEnd.slice(0, 7);
}
