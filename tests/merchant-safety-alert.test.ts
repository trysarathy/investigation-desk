import { describe, expect, it } from "vitest";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SafetyAlert } from "@/components/ui/SafetyAlert";
import { freezeUnreadOf, mimickedSender, safetyAlertFromMatch, transferOfExceptionId } from "@/lib/clearline/merchant/safety-alert";
import { safetyAlertModel } from "@/components/ui/safety";
import { SAFETY_TYPES } from "@/lib/clearline/merchant/suggest-fix";

const tx = { network: "tron", symbol: "USDT", tokenContract: "TFakeContract", txHash: "fict_tx_1", from: "TSender1", to: "TDeposit1" };

describe("safetyAlertFromMatch (SA: only the engine's own safety rules raise an alert)", () => {
  it("no alert for an ordinary rule or no rule", () => {
    expect(safetyAlertFromMatch("M4.tolerance.underpayment_beyond_band", tx)).toBeNull();
    expect(safetyAlertFromMatch(null, tx)).toBeNull();
  });
  it("a look-alike token is a counterfeit alert with the contract as evidence", () => {
    const a = safetyAlertFromMatch("M1.identity.lookalike_token", tx)!;
    expect(a.kind).toBe("counterfeit_token");
    expect(a.evidence).toContainEqual({ label: "Token contract", value: "TFakeContract" });
    expect(safetyAlertModel(a).title).toBe("Not real USDT");
  });
  it("wrong network names the network asked for", () => {
    const a = safetyAlertFromMatch("M1.identity.wrong_network", { ...tx, network: "ethereum" }, "tron")!;
    expect(safetyAlertModel(a).sentence).toBe("The invoice asked for Tron, but the payment arrived on Ethereum.");
  });
  it("a frozen sender points at the sender, a frozen deposit at the deposit address", () => {
    expect(safetyAlertFromMatch("M1.identity.issuer_frozen_sender", tx)!.address).toBe("TSender1");
    expect(safetyAlertFromMatch("M1.identity.issuer_frozen_deposit", tx)!.address).toBe("TDeposit1");
  });
  it("a freeze check that could not be read is an amber alert, never 'not frozen', and keeps its re-run fix (B274)", () => {
    const a = safetyAlertFromMatch("M1.identity.issuer_freeze_unknown", tx)!;
    expect(a.kind).toBe("freeze_unchecked");
    expect(a.evidence).toContainEqual({ label: "From", value: "TSender1" });
    const m = safetyAlertModel(a);
    expect(m.title).toBe("Freeze check could not be read");
    expect(m.sentence).toBe("Clearline asked the USDT issuer's contract on Tron whether an address in this payment is frozen, and got no answer. That is not the same as not frozen.");
    expect(m.nextStep).toMatch(/^Re-run the chain check/);
    const html = renderToStaticMarkup(h(SafetyAlert, a));
    expect(html).toContain('data-kind="freeze_unchecked"');
    expect(html).toContain("Clearline never resolves this automatically.");
    // its suggested fix is still the missing-data one, not "Investigate"
    expect(SAFETY_TYPES["M1.identity.issuer_freeze_unknown"]).toBeUndefined();
    const none = safetyAlertModel({ kind: "freeze_unchecked", network: "ethereum", evidence: [] });
    expect(none.sentence).toMatch(/^Clearline asked the token issuer's contract on Ethereum /);
    expect(safetyAlertModel({ kind: "frozen_address", network: "tron", evidence: [] }).sentence).toBe("The token issuer has frozen an address in this payment on Tron.");
  });
  it("names the address (or both) whose freeze read failed, from the engine's history (B275)", () => {
    const hist = [{ ruleId: "M4.tolerance.x" }, { ruleId: "M1.identity.issuer_freeze_unknown", freezeUnread: ["TDeposit1"] }];
    expect(freezeUnreadOf(hist)).toEqual(["TDeposit1"]);
    expect(freezeUnreadOf([{ ruleId: "M1.identity.issuer_freeze_unknown" }])).toEqual([]);
    expect(freezeUnreadOf(undefined)).toEqual([]);
    const one = safetyAlertFromMatch("M1.identity.issuer_freeze_unknown", tx, null, null, ["TDeposit1"])!;
    const m = safetyAlertModel(one);
    expect(m.sentence).toBe("Clearline asked the USDT issuer's contract on Tron whether TDeposit1 is frozen, and got no answer. That is not the same as not frozen.");
    expect(m.evidence[0]).toEqual({ label: "Not checked", value: "TDeposit1" });
    const two = safetyAlertModel(safetyAlertFromMatch("M1.identity.issuer_freeze_unknown", tx, null, null, ["TDeposit1", "TSender1"])!);
    expect(two.sentence).toContain("whether TDeposit1 or TSender1 are frozen");
    expect(two.evidence.slice(0, 2)).toEqual([{ label: "Not checked", value: "TDeposit1" }, { label: "Not checked", value: "TSender1" }]);
    // other kinds ignore the list
    expect(safetyAlertFromMatch("M1.identity.issuer_frozen_sender", tx, null, null, ["X"])).not.toHaveProperty("unchecked");
  });
  it("without a transfer the alert still shows, with no invented evidence", () => {
    expect(safetyAlertFromMatch("M2.reference.address_poisoning", null)!.evidence).toEqual([]);
  });
});

describe("SafetyAlert on the /control payment and exception pages (what the page renders for a stored record)", () => {
  it("a counterfeit-token record renders the calm alert with the chain's own evidence and no auto-resolve", () => {
    const html = renderToStaticMarkup(h(SafetyAlert, safetyAlertFromMatch("M1.identity.lookalike_token", tx)!));
    expect(html).toContain("Not real USDT");
    expect(html).toContain("TFakeContract");
    expect(html).toContain("fict_tx_1");
    expect(html).toContain("Clearline never resolves this automatically.");
  });
  it("an ordinary exception renders nothing (the page shows no alert)", () => {
    expect(safetyAlertFromMatch("M4.tolerance.underpayment_beyond_band", tx)).toBeNull();
  });
});

describe("a transfer no invoice claims (B270)", () => {
  it("its exception id names the transfer; a receipt's or an invoice's does not", () => {
    const tron = "a".repeat(64), evm = `0x${"b".repeat(64)}`;
    expect(transferOfExceptionId(`EX-${tron}-0`)).toEqual({ txHash: tron, logIndex: 0 });
    expect(transferOfExceptionId(`EX-${evm}-17`)).toEqual({ txHash: evm, logIndex: 17 });
    expect(transferOfExceptionId(`EX-UR-tron-${tron}-0`)).toBeNull();
    expect(transferOfExceptionId("EX-INV-2001")).toBeNull();
    expect(transferOfExceptionId("EX-PAY-2612-000042")).toBeNull();
  });
  it("a payment to a look-alike deposit address renders the address-poisoning alert with both addresses", () => {
    const a = safetyAlertFromMatch("M1.identity.address_poisoning", { ...tx, to: "TDepoXXXXXXXXsit1" })!;
    expect(a.kind).toBe("address_poisoning");
    const html = renderToStaticMarkup(h(SafetyAlert, a));
    expect(html).toContain("TDepoXXXXXXXXsit1");
    expect(html).toContain("Clearline never resolves this automatically.");
  });
});

describe("the real sender a dust transfer imitates (B271)", () => {
  const net = "ethereum", dep = "0xDeP0000000000000000000000000000000000001";
  const payer = "0xAbCd1111111111111111111111111111111d1234", fake = "0xabcd2222222222222222222222222222222d1234";
  const bound = 2_000_000n;
  const paid = { network: net, from: payer, to: dep, amountBaseUnits: 500_000_000n };
  const dust = { network: net, from: fake, to: dep.toLowerCase(), amountBaseUnits: 1_000n };
  it("names the payer of a real payment to the same address whose ends match", () => {
    expect(mimickedSender(dust, [paid], bound)).toBe(payer);
  });
  it("names no one when the payment was itself dust, to another address, on another network, or the ends differ", () => {
    expect(mimickedSender(dust, [{ ...paid, amountBaseUnits: bound }], bound)).toBeNull();
    expect(mimickedSender(dust, [{ ...paid, to: "0xDeP0000000000000000000000000000000000002" }], bound)).toBeNull();
    expect(mimickedSender(dust, [{ ...paid, network: "polygon" }], bound)).toBeNull();
    expect(mimickedSender(dust, [{ ...paid, from: "0x9999111111111111111111111111111111111234" }], bound)).toBeNull();
  });
  it("names no one for a transfer above the dust bound, or when two different payers both look alike", () => {
    expect(mimickedSender({ ...dust, amountBaseUnits: bound + 1n }, [paid], bound)).toBeNull();
    const other = { ...paid, from: "0xabcd3333333333333333333333333333333d1234" };
    expect(mimickedSender(dust, [paid, other], bound)).toBeNull();
    expect(mimickedSender(dust, [paid, { ...paid, from: payer.toLowerCase() }], bound)).toBe(payer);
  });
  it("the alert shows both full addresses, look-alike first, and still never resolves itself", () => {
    const a = safetyAlertFromMatch("M1.identity.address_poisoning", { ...tx, network: net, from: fake, to: dep }, null, { lookalike: fake, known: payer })!;
    const m = safetyAlertModel(a);
    expect(m.evidence.slice(0, 2)).toEqual([{ label: "Look-alike address", value: fake }, { label: "Known address", value: payer }]);
    expect(m.sentence).toMatch(/^0xabcd.*starts and ends like your known address 0xAbCd.*, but the middle is different\.$/);
    expect(renderToStaticMarkup(h(SafetyAlert, a))).toContain("Clearline never resolves this automatically.");
  });
  it("without the parties the alert stays as before and names no address it does not have", () => {
    const a = safetyAlertFromMatch("M1.identity.address_poisoning", tx, null, null)!;
    expect(a.lookalike).toBeUndefined();
    expect(safetyAlertModel(a).sentence).toContain("an address you already know");
  });
});
