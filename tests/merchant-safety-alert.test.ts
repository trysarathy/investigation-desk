import { describe, expect, it } from "vitest";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SafetyAlert } from "@/components/ui/SafetyAlert";
import { safetyAlertFromMatch, transferOfExceptionId } from "@/lib/clearline/merchant/safety-alert";
import { safetyAlertModel } from "@/components/ui/safety";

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
