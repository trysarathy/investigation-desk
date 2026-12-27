/** One row of Admin > Pending invitations, as the members page holds it (B252). Never the link or its hash. */
export interface InvitationCsvInput {
  email: string;
  role: string;
  expiresAt: string;
  expired: boolean;
}

export const INVITATIONS_CSV_HEADER = ["email", "role", "status", "expires_at"] as const;

/**
 * Admin > Pending invitations "Export CSV" (B252; brief design rules: every table exports). The table's rows in its
 * order, with the screen's words: the role's name and "Pending invitation" or "Expired". The expiry is written as an
 * ISO time in UTC so a spreadsheet can sort it. The one-time link is never stored, so it cannot be in the file. Cells
 * are made safe for a spreadsheet by the caller (draftCell).
 */
export function invitationsCsvRows(rows: readonly InvitationCsvInput[], roleLabel: (r: string) => string): string[][] {
  const out: string[][] = [[...INVITATIONS_CSV_HEADER]];
  for (const i of rows) out.push([i.email, roleLabel(i.role), i.expired ? "Expired" : "Pending invitation", new Date(i.expiresAt).toISOString()]);
  return out;
}
