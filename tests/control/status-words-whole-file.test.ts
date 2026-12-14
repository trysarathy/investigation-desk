/**
 * B-01 against PostgreSQL 16 (customer test, 9 Dec 2026): the upload preview shows the first 20 rows, and the mapping
 * form offered only the status words in them. "Overpaid", "Underpaid" and "Partially paid" first appeared later, so 25
 * valid rows were rejected as unmapped_status. The preview now also carries every distinct word of each word-list
 * column across the whole stored file. Fictional values only.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeOwner, ownerDb, resetBlank } from "./harness";
import { liveCtx, seedLiveMerchants, useTestStorage, type LiveSeed } from "./upload-harness";
import { closeDatabase } from "../../src/server/db/client";
import type { TenantContext } from "../../src/server/tenant";
import { createUpload, uploadPreview } from "../../src/server/uploads";

let s: LiveSeed;
let fin: TenantContext;

/** 30 provider rows: "Completed" in the first 20, the edge-case words only after them. */
function exportCsv(): Uint8Array {
  const later = ["Overpaid", "Underpaid", "Partially paid", "Completed", "Overpaid", "Held", "Completed", "Underpaid", "Completed", "Partially paid"];
  const rows = Array.from({ length: 30 }, (_, i) => `ORD-${1000 + i},P-${1000 + i},${(100 + i).toFixed(2)},${i < 20 ? "Completed" : later[i - 20]}`);
  return new TextEncoder().encode(["Order,Payment,Amount,Status", ...rows].join("\n") + "\n");
}

beforeAll(async () => {
  useTestStorage();
  await resetBlank();
  s = await seedLiveMerchants(ownerDb());
  fin = await liveCtx(s, "finance@live-a.example", "a");
}, 120_000);
afterAll(async () => { await closeDatabase(); await closeOwner(); });

describe("B-01: the mapping step is offered every status word in the file", () => {
  it("the preview shows 20 rows but lists the status words of all 30, in the order they first appear", async () => {
    const up = await createUpload(fin, { entityId: "ENT-LIVE-SG", fileType: "provider_export", fileName: "month.csv", bytes: exportCsv() }, `b01-${Date.now()}`);
    const { preview } = await uploadPreview(fin, up.upload.id);
    expect(preview.rows).toHaveLength(20);
    expect(preview.rows.map((r) => r[3])).toEqual(Array(20).fill("Completed"));
    expect(preview.columnWords?.Status).toEqual(["Completed", "Overpaid", "Underpaid", "Partially paid", "Held"]);
    // ids and amounts are not word lists here only because every value is distinct; they are short, so they are listed
    // (≤ 100 values), and the form only uses the words of the column a status or network field is mapped to
    expect(preview.columnWords?.Order).toHaveLength(30);
  });
});
