// Platform plan C5: the one interface a ledger poster implements, so posting is not written for Xero alone.
//
// What a posting is comes from docs/POSTING_RULES.md §11 (DRAFT, pending sign-off): one Xero record per approved
// entry, amounts as decimal strings (never floats), the date already in the ledger organisation's timezone, one
// idempotency key. Nothing here posts. The Xero poster is C3 and is not built until §11.9 is signed; QuickBooks Online
// is not built at all (docs/LEDGER_CONNECT.md). Both refuse, so a caller can never mistake "not built" for "posted".
import type { LedgerProvider } from "../connect/providers";

/** A decimal string with exactly the currency's decimals, e.g. "1348.65". */
export type DecimalString = string;

export interface PostingLine { account: string; amount: DecimalString; description: string }
export interface PostingRequest {
  /** clearline:<org>:<proposal id>:<version> (§11.1 P1). */
  idempotencyKey: string;
  kind: "payment" | "credit_note" | "manual_journal" | "bank_transaction";
  /** YYYY-MM-DD in the ledger organisation's timezone (§11.1 P3). */
  date: string;
  currency: string;
  reference: string;
  lines: PostingLine[];
  /** The ledger's invoice a payment or credit note is applied to. */
  invoiceId?: string;
}
export interface PostingResult { status: "posted"; externalId: string; idempotencyKey: string }

export class LedgerPostRefused extends Error {
  constructor(readonly code: "NOT_BUILT" | "AWAITING_SIGN_OFF", message: string) { super(message); }
}

export interface LedgerPoster {
  readonly provider: LedgerProvider;
  /** Whether this poster can post at all in this build. */
  readonly built: boolean;
  post(request: PostingRequest): Promise<PostingResult>;
}

/** QuickBooks Online: an interface only. Clearline does not post to QuickBooks; use the accounting export file. */
export class QboPoster implements LedgerPoster {
  readonly provider = "qbo" as const;
  readonly built = false;
  async post(_request: PostingRequest): Promise<PostingResult> {
    throw new LedgerPostRefused("NOT_BUILT", "Posting to QuickBooks Online is not built. Nothing was posted; use the accounting export file.");
  }
}

/** Xero until C3: posting waits for the posting rules (POSTING_RULES.md §11) to be signed. */
export class XeroPosterAwaitingSignOff implements LedgerPoster {
  readonly provider = "xero" as const;
  readonly built = false;
  async post(_request: PostingRequest): Promise<PostingResult> {
    throw new LedgerPostRefused("AWAITING_SIGN_OFF", "Posting to Xero is not built until the posting rules (docs/POSTING_RULES.md §11) are signed. Nothing was posted.");
  }
}

export function posterFor(provider: LedgerProvider): LedgerPoster {
  return provider === "qbo" ? new QboPoster() : new XeroPosterAwaitingSignOff();
}
