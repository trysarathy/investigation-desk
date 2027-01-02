import { describe, expect, it } from "vitest";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildLineage, rawEventJson, type LineageInput } from "@/lib/clearline/merchant/lineage";
import { TxLineage, TxRawEvent } from "@/components/merchant/lineage";

const base: LineageInput = {
  orderId: "INV-1", pendingTransfers: 0, decision: "matched_with_difference", ruleId: "R-TOL-1", differences: ["Underpaid USD -12.40"], postingEnabled: false,
  transfer: { network: "tron", networkLabel: "Tron", txHash: "9f3a7c0e00000000000000000000c21e", logIndex: 3, block: 68220388, confirmations: 41,
    symbol: "USDT", tokenContract: "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t", amountBaseUnits: "2487600000", decimals: 6, to: "TXc2rB9", toLabel: "Treasury – Tron",
    finality: { state: "final", label: "Final" } },
  journal: { id: "JE-7731", status: "proposed", currency: "USD", requiresApproval: true,
    lines: [{ side: "debit", account: "Provider clearing", amountMinor: "248760" }, { side: "debit", account: "Payment shortfall expense", amountMinor: "1240" }, { side: "credit", account: "Accounts receivable", amountMinor: "250000" }] },
  sync: null,
};

describe("buildLineage (v4 M3b transaction detail)", () => {
  it("lists the five steps in the brief's order", () => {
    expect(buildLineage(base).map((s) => s.title)).toEqual(["Chain event", "Normalized transfer", "Match", "Journal entry", "Xero sync"]);
  });
  it("shows the raw base units and decimals next to the normalized amount, exactly (bigint)", () => {
    const n = buildLineage(base)[1];
    expect(n.line).toBe("2,487.600000 USDT → Treasury – Tron"); // B392: every decimal the token has, as mockup 03
    expect(n.detail[0]).toContain("raw 2487600000 · decimals 6");
    const big = buildLineage({ ...base, transfer: { ...base.transfer!, amountBaseUnits: "123456789012345678901234", decimals: 18, symbol: "X" } })[1];
    expect(big.line.startsWith("123,456.789012345678901234 X")).toBe(true);
    const whole = buildLineage({ ...base, transfer: { ...base.transfer!, amountBaseUnits: "5", decimals: 0, symbol: "Y" } })[1];
    expect(whole.line.startsWith("5 Y →")).toBe(true);
  });
  it("names the token standard of the Transfer event on the networks read as event logs, and no other (B392)", () => {
    expect(buildLineage(base)[0].line).toBe("Tron · block 68,220,388 · TRC-20 Transfer · log 3");
    for (const network of ["ethereum", "base", "polygon", "arbitrum_one", "arbitrum-one"]) {
      expect(buildLineage({ ...base, transfer: { ...base.transfer!, network } })[0].line).toContain("· ERC-20 Transfer · log 3");
    }
    for (const network of ["solana", "ton", "unknown"]) {
      expect(buildLineage({ ...base, transfer: { ...base.transfer!, network } })[0].line).toContain("· Transfer · log 3");
    }
  });
  it("tags the normalized transfer 'Verified issuer contract' only when its contract is on the issuer list (B228)", () => {
    expect(buildLineage({ ...base, transfer: { ...base.transfer!, issuerContract: true } })[1].badge).toBe("Verified issuer contract");
    expect(buildLineage({ ...base, transfer: { ...base.transfer!, issuerContract: false } })[1].badge).toBeUndefined();
    expect(buildLineage(base)[1].badge).toBeUndefined(); // not known: no claim
    expect(buildLineage({ ...base, transfer: null }).some((x) => x.badge)).toBe(false);
  });
  it("links the chain event's transaction to its explorer only when one is given (B229)", () => {
    const c = buildLineage({ ...base, transfer: { ...base.transfer!, explorer: { href: "https://tronscan.org/#/transaction/9f3a", label: "Tronscan" } } })[0];
    expect(c.explorer).toEqual({ href: "https://tronscan.org/#/transaction/9f3a", label: "Tronscan", hash: "9f3a7c…c21e" });
    expect(c.detail[0].startsWith(c.explorer!.hash)).toBe(true);
    expect(buildLineage({ ...base, transfer: { ...base.transfer!, explorer: null } })[0].explorer).toBeUndefined();
    expect(buildLineage(base)[0].explorer).toBeUndefined();
    expect(buildLineage({ ...base, transfer: null })[0].explorer).toBeUndefined();
  });
  it("renders the explorer link between the hash and the confirmations, opening in a new tab (B229)", () => {
    const steps = buildLineage({ ...base, transfer: { ...base.transfer!, explorer: { href: "https://tronscan.org/#/transaction/9f3a", label: "Tronscan" } } });
    const html = renderToStaticMarkup(h(TxLineage, { steps }));
    expect(html).toMatch(/9f3a7c…c21e<\/span> <a [^>]*href="https:\/\/tronscan\.org\/#\/transaction\/9f3a"[^>]*>Tronscan ↗<\/a> · 41 confirmations · <b[^>]*>Final<\/b>/);
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(renderToStaticMarkup(h(TxLineage, { steps: buildLineage(base) }))).not.toContain("<a ");
  });
  it("marks a not-final transfer as waiting", () => {
    expect(buildLineage({ ...base, transfer: { ...base.transfer!, finality: { state: "pending", label: "Confirmed (12 of 19)" } } })[0].state).toBe("waiting");
  });
  it("gives the band as a stated rule, never a percentage", () => {
    const m = buildLineage(base)[2];
    expect(m.line).toContain("Medium confidence");
    expect(m.detail.join(" ")).not.toMatch(/\d+%|0\.\d\d/);
  });
  it("names the invoice's customer after the invoice, as mockup 03 does (B291)", () => {
    expect(buildLineage({ ...base, customer: " Lumen Retail " })[2].line).toBe("INV-1 · Lumen Retail · Matched with a difference · Medium confidence");
    // whose invoice it is, whatever the decision: an exception still names the invoice's customer, never a payer
    expect(buildLineage({ ...base, decision: "exception", customer: "Lumen Retail" })[2].line).toBe("INV-1 · Lumen Retail · Exception · Low confidence");
    // no source names one: nothing is guessed
    for (const customer of [null, undefined, "  "]) expect(buildLineage({ ...base, customer })[2].line).toBe("INV-1 · Matched with a difference · Medium confidence");
  });
  it("B302: a payment the engine held says why in plain words, never only a rule code", () => {
    const held = "Settlement batch B-1 does not tie to the cent. No bank credit equals the net.";
    const ex = buildLineage({ ...base, decision: "exception", reason: null, heldBecause: held })[2];
    expect(ex.detail[0]).toBe(held);
    expect(ex.detail.at(-1)).toMatch(/^Rule /);
    // a closed payment keeps its own reason; a held reason never shows on it
    const ok = buildLineage({ ...base, decision: "matched", reason: "Sender wallet on file", heldBecause: held })[2];
    expect(ok.detail).not.toContain(held);
    expect(ok.detail[0]).toBe("Sender wallet on file");
    // nothing stored: nothing invented
    for (const heldBecause of [null, undefined, "  "]) expect(buildLineage({ ...base, decision: "exception", reason: null, heldBecause })[2].detail[0]).toMatch(/^(Rule |.*USD)/);
  });
  it("calls a journal balanced only when debits equal credits", () => {
    expect(buildLineage(base)[3].line).toBe("JE-7731 · draft · balanced");
    const off = { ...base.journal!, lines: base.journal!.lines.slice(0, 2) };
    expect(buildLineage({ ...base, journal: off })[3].line).toContain("not balanced");
  });
  it("never claims a Xero write while posting is off", () => {
    const s = buildLineage(base)[4];
    expect(s.state).toBe("not_started");
    expect(s.line).toBe("Awaiting approval");
    expect(s.detail[0]).toContain("nothing written to Xero");
  });
  it("says what is missing when there is no transfer and no journal", () => {
    const steps = buildLineage({ ...base, transfer: null, journal: null, decision: "exception" });
    expect(steps[0]).toMatchObject({ state: "not_started", line: "No on-chain transfer recorded for this invoice" });
    expect(steps[3].line).toBe("Proposed once the payment is matched");
    expect(steps[2].state).toBe("waiting");
  });
});

describe("raw event under the lineage (B230, mockup 03 \"RAW EVENT\")", () => {
  const t = { txHash: "9f3a7c0e00000000000000000000c21e", block: 68220388, logIndex: 3, from: "TJk7mQ2aaaaaaaaaaaaaaaaaaaaa8QwP", to: "TXc2rB9bbbbbbbbbbbbbbbbbbbbb1mNa",
    amountBaseUnits: "123456789012345678901234", tokenContract: "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t", network: "tron", symbol: "USDT" };
  it("is the stored Transfer event, every value in full and the amount as the exact base-unit string", () => {
    expect(JSON.parse(rawEventJson(t))).toEqual({ tx_hash: t.txHash, block: 68220388, event: "Transfer", log_index: 3, from: t.from, to: t.to,
      value: "123456789012345678901234", token_contract: t.tokenContract });
  });
  it("adds nothing the stored record does not hold (no block hash, no network or symbol)", () => {
    const keys = Object.keys(JSON.parse(rawEventJson(t)));
    expect(keys).toEqual(["tx_hash", "block", "event", "log_index", "from", "to", "value", "token_contract"]);
  });
  it("renders under a 'Raw event' heading, escaped, in a box", () => {
    const html = renderToStaticMarkup(h(TxRawEvent, { transfer: { ...t, from: "<script>" } }));
    expect(html).toContain(">Raw event</h3>");
    expect(html).toContain("&quot;tx_hash&quot;: &quot;9f3a7c0e00000000000000000000c21e&quot;");
    expect(html).not.toContain("<script>");
  });
});

describe("TxLineage fact lines in the mockup's fonts (B408)", () => {
  const html = (steps = buildLineage(base)) => renderToStaticMarkup(h(TxLineage, { steps }));
  const text = (s: string) => s.replace(/<[^>]+>/g, "");
  it("puts only the hash in the code font and the finality word in bold, the text unchanged", () => {
    const out = html();
    expect(out).toMatch(/<span class="[^"]*lineageMono[^"]*">9f3a7c…c21e<\/span> · 41 confirmations · <b class="[^"]*lineageFinal[^"]*">Final<\/b>/);
    expect(text(out)).toContain("9f3a7c…c21e · 41 confirmations · Final");
    expect(out).not.toMatch(/<p class="[^"]*lineageMono/);
  });
  it("keeps the explorer link between the code-font hash and the confirmations", () => {
    const out = html(buildLineage({ ...base, transfer: { ...base.transfer!, explorer: { href: "https://tronscan.org/#/transaction/9f3a", label: "Tronscan" } } }));
    expect(out).toMatch(/<span class="[^"]*lineageMono[^"]*">9f3a7c…c21e<\/span> <a [^>]*>Tronscan ↗<\/a> · 41 confirmations · <b/);
  });
  it("puts the base units and the contract in the code font, the words in the text font", () => {
    const out = html();
    expect(out).toMatch(/raw <span class="[^"]*lineageMono[^"]*">2487600000<\/span> · decimals 6 · contract <span class="[^"]*lineageMono[^"]*">TR7NHq…Lj6t<\/span>/);
  });
  it("shows a chain line without a finality as it is, hash still in the code font", () => {
    const out = html(buildLineage({ ...base, transfer: { ...base.transfer!, finality: null } }));
    expect(text(out)).toContain("9f3a7c…c21e · 41 confirmations");
    expect(out).not.toContain("lineageFinal");
  });
});
