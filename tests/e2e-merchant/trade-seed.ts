/**
 * v1/ledger-grade part 6 (test only): the fictional Wool World trade for the merchant test world, when the suite runs
 * with CLEARLINE_TRADE_FINANCE=1. Through the real services as Finance of Straits Demo (runtime login, row-level
 * security, the suite's upload storage): case WW-2026-0471 with the MT700, the clean set and then the planted set as
 * new versions (three possible discrepancies), and case WW-2026-0471-C with the clean set only (none).
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { Pool } from "pg";
import { resolveTenant } from "../../src/server/tenant";
import { createTradeCase, importMt700, runTradeCrossCheck, uploadTradeDocument } from "../../src/server/trade";

const DIR = path.resolve("samples/trade");
const files = (set: "clean" | "planted") => readdirSync(path.join(DIR, set)).sort().map((f) => {
  const bytes = new Uint8Array(readFileSync(path.join(DIR, set, f)));
  return { fileName: f, bytes, docType: JSON.parse(Buffer.from(bytes).toString("utf8")).type as string };
});
let n = 0;
const key = () => `trade-seed-${++n}-${Date.now()}`;

export const TRADE_SEED = { org: "straits-demo-sg", preparer: "finance@straits-demo.example", planted: "WW-2026-0471", clean: "WW-2026-0471-C" } as const;

export async function seedTrade(ownerUrl: string) {
  const pool = new Pool({ connectionString: ownerUrl });
  const { rows } = await pool.query("select id, name from users where email = $1", [TRADE_SEED.preparer]);
  await pool.end();
  const ctx = await resolveTenant({ userId: rows[0].id, name: rows[0].name, email: TRADE_SEED.preparer }, TRADE_SEED.org);
  const mt = new Uint8Array(readFileSync(path.join(DIR, "wool-world-mt700.txt")));
  for (const [ref, sets, date] of [[TRADE_SEED.planted, ["clean", "planted"], "2026-11-27"], [TRADE_SEED.clean, ["clean"], "2026-11-25"]] as const) {
    const id = (await createTradeCase(ctx, { reference: ref, title: `Wool World Pty Ltd → CoatsRUs Pte Ltd, 8,000 kg wool${ref === TRADE_SEED.clean ? " (clean set)" : ""} (fictional)` }, key())).body.id;
    await importMt700(ctx, id, { fileName: "wool-world-mt700.txt", bytes: mt }, key());
    for (const set of sets) {
      for (const f of files(set)) {
        try { await uploadTradeDocument(ctx, id, f, key()); } catch (e) { if (!/same file/.test((e as Error).message)) throw e; }
      }
    }
    await runTradeCrossCheck(ctx, id, { presentationDate: date }, key());
  }
}
