/**
 * v3 Step 5 (master prompt §8 component library, §5.2 safety checks): HashPill (copy, explorer link, network/token
 * badge, wrong-network warning) and SafetyAlert (counterfeit token, look-alike address, wrong network, frozen address:
 * a calm, evidenced alert that is never resolved automatically).
 */
import { describe, expect, it } from "vitest";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { hashPillModel, safetyAlertModel, SAFETY_KINDS } from "../src/components/ui/safety";
import { HashPill } from "../src/components/ui/HashPill";
import { SafetyAlert } from "../src/components/ui/SafetyAlert";

const TX = "a".repeat(64);

describe("hashPillModel", () => {
  it("badge names token and network in plain words; nothing to warn about", () => {
    const m = hashPillModel({ value: TX, network: "tron", token: "USDT", expectedNetwork: "tron", expectedToken: "USDT", contractCheck: "canonical" });
    expect(m.badge).toBe("USDT · Tron");
    expect(m.warnings).toEqual([]);
    expect(m.tone).toBe("ok");
  });

  it("wrong network is an exception with both networks named", () => {
    const m = hashPillModel({ value: TX, network: "ethereum", token: "USDT", expectedNetwork: "tron" });
    expect(m.tone).toBe("exception");
    expect(m.warnings).toEqual(["Wrong network: arrived on Ethereum, the invoice asked for Tron."]);
  });

  it("wrong token and a non-canonical contract are exceptions; an unchecked contract only needs review", () => {
    expect(hashPillModel({ value: TX, network: "tron", token: "USDC", expectedToken: "USDT" }).warnings).toEqual(["Wrong token: USDC, the invoice asked for USDT."]);
    const fake = hashPillModel({ value: TX, network: "tron", token: "USDT", contractCheck: "not_canonical" });
    expect(fake.tone).toBe("exception");
    expect(fake.warnings[0]).toBe("Not the issuer's USDT contract on Tron.");
    const unchecked = hashPillModel({ value: TX, network: "tron", token: "USDT", contractCheck: "unchecked" });
    expect(unchecked.tone).toBe("review");
    expect(unchecked.warnings).toEqual(["Token contract not checked yet."]);
  });

  it("network ids compare case-insensitively and unknown networks are shown as given", () => {
    expect(hashPillModel({ value: TX, network: "Tron", expectedNetwork: "tron" }).tone).toBe("ok");
    expect(hashPillModel({ value: TX, network: "solana", token: "USDC" }).badge).toBe("USDC · solana");
  });
});

describe("HashPill", () => {
  it("renders the shortened hash with copy and explorer link, the badge, and the warning as text (not colour alone)", () => {
    const html = renderToStaticMarkup(h(HashPill, { value: TX, network: "ethereum", token: "USDT", expectedNetwork: "tron" }));
    expect(html).toContain("aaaaaa…aaaa");
    expect(html).toContain("https://etherscan.io/tx/0x" + TX);
    expect(html).toContain("Copy transaction hash");
    expect(html).toContain("USDT · Ethereum");
    expect(html).toContain("Wrong network: arrived on Ethereum, the invoice asked for Tron.");
    expect(html).toContain('data-tone="exception"');
    expect(html).not.toMatch(/#[0-9a-fA-F]{3,6}\b|rgb\(/);
  });
});

describe("safetyAlertModel", () => {
  it("every kind has a title, one sentence, a next step, and says it is never resolved automatically", () => {
    for (const kind of SAFETY_KINDS) {
      const m = safetyAlertModel({ kind, network: "tron", token: "USDT", evidence: [{ label: "Transaction", value: TX }] });
      expect(m.title.length).toBeGreaterThan(0);
      expect(m.sentence.endsWith(".")).toBe(true);
      expect(m.nextStep.endsWith(".")).toBe(true);
      expect(m.autoResolved).toBe(false);
    }
  });

  it("counterfeit names the token and network; plain English, no jargon", () => {
    const m = safetyAlertModel({ kind: "counterfeit_token", network: "ethereum", token: "USDT", evidence: [] });
    expect(m.title).toBe("Not real USDT");
    expect(m.sentence).toBe("This token calls itself USDT, but its contract is not the issuer's USDT contract on Ethereum, so it is not a payment.");
    expect(m.sentence + m.nextStep).not.toMatch(/ERC-20|UTXO|subledger|verified/i);
  });

  it("look-alike address shows both addresses so a person can compare them", () => {
    const m = safetyAlertModel({ kind: "address_poisoning", network: "tron", lookalike: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE", known: "TQn9Y2khEsLabcdefghijkMeRDow5KcbLSE", evidence: [] });
    expect(m.sentence).toContain("TQn9Y2…bLSE");
    expect(m.evidence.map((e) => e.label)).toEqual(["Look-alike address", "Known address"]);
  });

  it("look-alike address without the known address never names one it does not have (B270 follow-up)", () => {
    const none = safetyAlertModel({ kind: "address_poisoning", network: "base", evidence: [] });
    expect(none.sentence).toBe("An address in this transfer starts and ends like an address you already know, but the middle is different.");
    const onlyLook = safetyAlertModel({ kind: "address_poisoning", network: "tron", lookalike: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE", evidence: [] });
    expect(onlyLook.sentence).toBe("TQn9Y2…bLSE starts and ends like an address you already know, but the middle is different.");
    const both = safetyAlertModel({ kind: "address_poisoning", network: "tron", lookalike: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE", known: "TQn9Y2khEsLabcdefghijkMeRDow5KcbLSE", evidence: [] });
    expect(both.sentence).toMatch(/^TQn9Y2…bLSE starts and ends like your known address TQn9Y2…bLSE, but the middle is different\.$/);
    for (const m of [none, onlyLook, both]) expect(m.sentence).not.toMatch(/known address an? |a known address/);
  });

  it("wrong network names both networks; frozen states its coverage honestly", () => {
    expect(safetyAlertModel({ kind: "wrong_network", network: "ethereum", expectedNetwork: "tron", evidence: [] }).sentence)
      .toBe("The invoice asked for Tron, but the payment arrived on Ethereum.");
    const f = safetyAlertModel({ kind: "frozen_address", network: "tron", token: "USDT", evidence: [] });
    expect(f.note).toMatch(/partial/i);
  });
});

describe("SafetyAlert", () => {
  it("renders title, sentence, evidence, next step and the never-automatic line; no raw colours", () => {
    const html = renderToStaticMarkup(h(SafetyAlert, { kind: "wrong_network", network: "ethereum", expectedNetwork: "tron", evidence: [{ label: "Transaction", value: TX }] }));
    expect(html).toContain("Wrong network");
    expect(html).toContain("The invoice asked for Tron, but the payment arrived on Ethereum.");
    expect(html).toContain("Transaction");
    expect(html).toContain("Clearline never resolves this automatically.");
    expect(html).toContain('data-kind="wrong_network"');
    expect(html).not.toMatch(/#[0-9a-fA-F]{3,6}\b|rgb\(/);
  });
});

describe("/components page", () => {
  it("shows HashPill and SafetyAlert examples", async () => {
    const { default: Page } = await import("../src/app/components/page");
    const html = renderToStaticMarkup(h(Page));
    expect(html).toContain("Hash pill");
    expect(html).toContain("Safety alerts");
    expect(html).toContain("Not real USDT");
  });
});
