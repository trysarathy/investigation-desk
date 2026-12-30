/**
 * Models for HashPill and SafetyAlert (master prompt v3 §8 component library, §5.2 safety checks). Pure: the checks
 * themselves run in the chain and matching code; these only turn their results into plain words. A safety alert is
 * never resolved automatically.
 */
import { shortenMiddle } from "./logic";

const NETWORK_NAMES: Readonly<Record<string, string>> = {
  tron: "Tron", ethereum: "Ethereum", bsc: "BNB Chain", polygon: "Polygon", base: "Base", arbitrum: "Arbitrum", arbitrum_one: "Arbitrum", optimism: "Optimism",
};
export const networkName = (n: string | null | undefined): string => (n ? NETWORK_NAMES[n.toLowerCase()] ?? n : "an unknown network");
const same = (a?: string | null, b?: string | null) => (a ?? "").toLowerCase() === (b ?? "").toLowerCase();

export type ContractCheck = "canonical" | "not_canonical" | "unchecked";
export type Tone = "ok" | "review" | "exception";

export interface HashPillInput {
  value: string;
  network?: string | null;
  token?: string | null;
  /** What the invoice or payment request asked for; omitted = nothing to compare. */
  expectedNetwork?: string | null;
  expectedToken?: string | null;
  /** Result of the token-contract check against the issuer's contract for that network. */
  contractCheck?: ContractCheck;
}
export interface HashPillModel { badge: string | null; warnings: string[]; tone: Tone }

export function hashPillModel(i: HashPillInput): HashPillModel {
  const warnings: string[] = [];
  let tone: Tone = "ok";
  if (i.expectedNetwork && i.network && !same(i.network, i.expectedNetwork)) {
    warnings.push(`Wrong network: arrived on ${networkName(i.network)}, the invoice asked for ${networkName(i.expectedNetwork)}.`);
    tone = "exception";
  }
  if (i.expectedToken && i.token && !same(i.token, i.expectedToken)) {
    warnings.push(`Wrong token: ${i.token}, the invoice asked for ${i.expectedToken}.`);
    tone = "exception";
  }
  if (i.contractCheck === "not_canonical") {
    warnings.push(`Not the issuer's ${i.token ?? "token"} contract on ${networkName(i.network)}.`);
    tone = "exception";
  } else if (i.contractCheck === "unchecked") {
    warnings.push("Token contract not checked yet.");
    if (tone === "ok") tone = "review";
  }
  const parts = [i.token, i.network ? networkName(i.network) : null].filter(Boolean);
  return { badge: parts.length ? parts.join(" · ") : null, warnings, tone };
}

// freeze_unchecked (B274): the issuer freeze read was attempted and failed. A review, not an exception: it is shown in
// amber and never reads as "not frozen".
export const SAFETY_KINDS = ["counterfeit_token", "address_poisoning", "wrong_network", "frozen_address", "freeze_unchecked"] as const;
export type SafetyKind = (typeof SAFETY_KINDS)[number];
export interface Evidence { label: string; value: string }
export interface SafetyAlertInput {
  kind: SafetyKind;
  network?: string | null;
  token?: string | null;
  expectedNetwork?: string | null;
  /** address_poisoning: the look-alike and the known counterparty address. */
  lookalike?: string;
  known?: string;
  /** frozen_address: the frozen address. */
  address?: string;
  /** freeze_unchecked (B275): the addresses whose freeze read failed, when the engine recorded them. */
  unchecked?: readonly string[];
  evidence: readonly Evidence[];
}
export interface SafetyAlertModel { title: string; sentence: string; nextStep: string; note: string | null; evidence: Evidence[]; autoResolved: false }

export function safetyAlertModel(i: SafetyAlertInput): SafetyAlertModel {
  const net = networkName(i.network);
  const token = i.token ?? "the token";
  // never "the the token issuer" when the token is not known
  const issuer = i.token ? `the ${i.token} issuer` : "the token issuer";
  const evidence = [...i.evidence];
  switch (i.kind) {
    case "counterfeit_token":
      return {
        title: `Not real ${i.token ?? "stablecoin"}`,
        sentence: `This token calls itself ${token}, but its contract is not the issuer's ${token} contract on ${net}, so it is not a payment.`,
        nextStep: "Leave the invoice open and keep this evidence; nothing was received.",
        note: null, evidence, autoResolved: false,
      };
    case "address_poisoning": {
      // B270 follow-up: say only what is known. Without the known address the sentence never names one
      // (it used to read "like your known address a known address").
      const a = i.lookalike ? shortenMiddle(i.lookalike) : "An address in this transfer";
      const b = i.known ? `your known address ${shortenMiddle(i.known)}` : "an address you already know";
      if (i.lookalike) evidence.unshift({ label: "Look-alike address", value: i.lookalike });
      if (i.known) evidence.splice(i.lookalike ? 1 : 0, 0, { label: "Known address", value: i.known });
      return {
        title: "Look-alike address",
        sentence: `${a} starts and ends like ${b}, but the middle is different.`,
        nextStep: "Do not copy this address. Compare it character by character with your own records before using it.",
        note: null, evidence, autoResolved: false,
      };
    }
    case "wrong_network":
      return {
        title: "Wrong network",
        sentence: `The invoice asked for ${networkName(i.expectedNetwork)}, but the payment arrived on ${net}.`,
        nextStep: `Check that the funds reached a wallet you control on ${net} before matching it to the invoice.`,
        note: null, evidence, autoResolved: false,
      };
    case "frozen_address":
      if (i.address) evidence.unshift({ label: "Frozen address", value: i.address });
      return {
        title: "Frozen address",
        sentence: `${issuer[0].toUpperCase()}${issuer.slice(1)} has frozen ${i.address ? shortenMiddle(i.address) : "an address"} in this payment on ${net}.`,
        nextStep: "Hold this payment and ask your compliance lead before treating it as received.",
        note: "Freeze checks cover USDT and USDC issuer freeze events only; coverage is partial.",
        evidence, autoResolved: false,
      };
    case "freeze_unchecked": {
      // B275: name the address (or both) when the engine recorded which read failed; otherwise "an address"
      const u = i.unchecked ?? [];
      u.forEach((a, n) => evidence.splice(n, 0, { label: "Not checked", value: a }));
      const which = u.length === 0 ? "an address in this payment is" : u.length === 1 ? `${shortenMiddle(u[0])} is` : `${u.map((a) => shortenMiddle(a)).join(" or ")} are`;
      return {
        title: "Freeze check could not be read",
        sentence: `Clearline asked ${issuer}'s contract on ${net} whether ${which} frozen, and got no answer. That is not the same as not frozen.`,
        nextStep: "Re-run the chain check, or check the address with the issuer, before treating this payment as received.",
        note: "Freeze checks cover USDT and USDC issuer freeze events only; coverage is partial.",
        evidence, autoResolved: false,
      };
    }
  }
}
