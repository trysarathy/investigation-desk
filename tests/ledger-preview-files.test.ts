import { describe, expect, it } from "vitest";
import { ledgerPreviewFiles } from "@/lib/clearline/merchant/ledger-preview-files";

describe("Ledger posting preview: files to take the journals into a ledger (B167)", () => {
  it("links the three existing exports, scoped to the previewed entity and month", () => {
    const f = ledgerPreviewFiles("SG-01", "2026-11");
    expect(f.map((x) => x.id)).toEqual(["journal-lines", "xero-draft", "quickbooks-draft"]);
    expect(f[0].href).toBe("/api/control/merchant/exports/journal-lines?entity=SG-01&month=2026-11");
    expect(f[1].href).toBe("/api/control/merchant/exports/journal-draft?entity=SG-01&month=2026-11&tool=xero");
    expect(f[2].href).toBe("/api/control/merchant/exports/journal-draft?entity=SG-01&month=2026-11&tool=quickbooks");
  });
  it("encodes an entity id so it cannot add a query parameter", () => {
    const [lines] = ledgerPreviewFiles("A&tool=x y", "2026-11");
    expect(lines.href).toBe("/api/control/merchant/exports/journal-lines?entity=A%26tool%3Dx%20y&month=2026-11");
  });
  it("says which journals each file holds, as journalDraftCsv selects them", () => {
    const f = ledgerPreviewFiles("E", "2026-11");
    expect(f[1].note).toMatch(/reconciliation is approved/); // xeroExportable: approved reconciliations only
    expect(f[2].note).toMatch(/proposed journals, not yet approved/); // draftable: status proposed only
  });
});
