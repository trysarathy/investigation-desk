/** v4 B157: Posting rules sign-off "Export CSV", built from the real catalogue (fictional worked examples only). */
import { describe, expect, it } from "vitest";
import { postingRulesCatalogue } from "../src/lib/clearline/merchant/posting-rules";
import { POSTING_RULE_GROUPS, POSTING_RULES_CSV_HEADER, postingRulesCsvRows } from "../src/lib/clearline/merchant/posting-rules-csv";
import { decimalToMinor } from "../src/lib/payments/rail";

const cat = postingRulesCatalogue();
const rows = postingRulesCsvRows(cat);
const col = (name: (typeof POSTING_RULES_CSV_HEADER)[number]) => POSTING_RULES_CSV_HEADER.indexOf(name);

describe("postingRulesCsvRows", () => {
  it("starts with the header and puts the version and the catalogue SHA-256 on every line", () => {
    expect(rows[0]).toEqual([...POSTING_RULES_CSV_HEADER]);
    for (const r of rows.slice(1)) {
      expect(r).toHaveLength(POSTING_RULES_CSV_HEADER.length);
      expect(r[col("version")]).toBe(cat.version);
      expect(r[col("catalogue_sha256")]).toBe(cat.sha256);
    }
  });
  it("has every pattern, in the page's section order, and one line per journal line (or one for an example that books nothing)", () => {
    const order = POSTING_RULE_GROUPS.flatMap(([g]) => cat.patterns.filter((p) => p.group === g).map((p) => p.id));
    const seen = [...new Set(rows.slice(1).map((r) => r[col("pattern")]))];
    expect(seen).toEqual(order);
    expect(new Set(seen)).toEqual(new Set(cat.patterns.map((p) => p.id)));
    const expected = cat.patterns.reduce((t, p) => t + (p.examples.length === 0 ? 1 : p.examples.reduce((u, e) => u + Math.max(1, e.lines.length), 0)), 0);
    expect(rows.length - 1).toBe(expected);
  });
  it("gives exact decimals that add up: debits equal credits for every balanced example", () => {
    const by = new Map<string, { d: bigint; c: bigint; cur: string }>();
    for (const r of rows.slice(1)) {
      if (!r[col("account")]) continue;
      const k = `${r[col("pattern")]}|${r[col("example")]}`;
      const x = by.get(k) ?? { d: 0n, c: 0n, cur: r[col("currency")] };
      if (r[col("debit")]) { expect(r[col("debit")]).toMatch(/^-?\d+\.\d{2}$/); x.d += decimalToMinor(r[col("debit")], 2); }
      if (r[col("credit")]) { expect(r[col("credit")]).toMatch(/^-?\d+\.\d{2}$/); x.c += decimalToMinor(r[col("credit")], 2); }
      expect(Boolean(r[col("debit")]) !== Boolean(r[col("credit")])).toBe(true);
      by.set(k, x);
    }
    for (const p of cat.patterns) for (const e of p.examples) if (e.balanced && e.lines.length) {
      const x = by.get(`${p.id}|${e.title}`)!;
      expect(x.d).toBe(x.c);
      expect(x.d).toBe(e.lines.filter((l) => l.side === "debit").reduce((t, l) => t + BigInt(l.amountMinor), 0n));
    }
  });
  it("says why an example books nothing, with the account columns empty", () => {
    const none = cat.patterns.flatMap((p) => p.examples.filter((e) => e.lines.length === 0).map((e) => ({ p, e })));
    for (const { p, e } of none) {
      const r = rows.find((x) => x[col("pattern")] === p.id && x[col("example")] === e.title)!;
      expect(r[col("account")]).toBe("");
      expect(r[col("note")]).toContain(`No entry: ${e.noEntry}`);
    }
  });
  it("uses the screen's words for the status", () => {
    const labels = new Set(rows.slice(1).map((r) => r[col("status")]));
    for (const l of labels) expect(l).toMatch(/^(Built: proposed today, pending sign-off|Drafted: not built, nothing proposed|Listed by reference \(earlier receipts product\))$/);
  });
});
