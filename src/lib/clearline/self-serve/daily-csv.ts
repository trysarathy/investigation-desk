import { draftCell } from "@/lib/clearline/exports/journal-drafts";

export interface DailyCsvRow { day: string; signups: number; active: number }

/**
 * v4 M3b platform console > Sign-ups > "Last 30 days" "Export CSV" (B169; brief design rules: every table exports).
 * The table's rows in its order (newest UTC day first) and nothing else: counts only, no organisation, name or email.
 */
export function signupsDailyCsvBody(rows: DailyCsvRow[]): string {
  const out = [["day_utc", "signups", "active_workspaces"], ...rows.map((r) => [r.day, String(r.signups), String(r.active)])];
  return out.map((r) => r.map(draftCell).join(",")).join("\r\n") + "\r\n";
}
