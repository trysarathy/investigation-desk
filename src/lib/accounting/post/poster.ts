// Platform plan C5: the one interface a ledger poster implements, so posting is not written for Xero alone.
//
// What a posting is comes from docs/POSTING_RULES.md §0 (approved 2026-12-08): one Xero record per part of an approved
// journal (a Payment, or the manual journal, written as a DRAFT), amounts as decimal strings (never floats), the date already in
// the ledger organisation's timezone, one idempotency key per record. The Xero poster sends one record; deciding what
// to send, and whether it may be sent, is src/server/ledger-posting.ts. QuickBooks Online is not built at all
// (docs/LEDGER_CONNECT.md) and refuses, so a caller can never mistake "not built" for "posted".
import { deleteXeroPayment, putPayment, reverseXeroJournal, writeDraftJournal, type LedgerSession } from "../connect/api";
import type { LedgerProvider } from "../connect/providers";

/** A decimal string with exactly the currency's decimals, e.g. "1348.65". */
export type DecimalString = string;

export interface PostingLine { account: string; amount: DecimalString; description: string }
export interface PostingRequest {
  /** One key per record: <posting key>-<part>. Xero's Idempotency-Key header. */
  idempotencyKey: string;
  kind: "payment" | "credit_note" | "manual_journal" | "bank_transaction";
  /** YYYY-MM-DD in the ledger organisation's timezone (§0.3). */
  date: string;
  currency: string;
  reference: string;
  lines: PostingLine[];
  /** The ledger's invoice a payment or credit note is applied to. */
  invoiceId?: string;
}
export interface PostingResult { status: "posted"; externalId: string; idempotencyKey: string }
/** One record Clearline wrote to the ledger, to take back (v4 M6, B114). */
export interface ReversalRequest { kind: "payment" | "manual_journal"; externalId: string; idempotencyKey: string }
/** deleted: a payment or draft journal; voided: a journal a person had posted in the ledger. already: it was so before. */
export interface ReversalResult { status: "reversed"; ledgerStatus: "DELETED" | "VOIDED"; already: boolean; externalId: string }

export class LedgerPostRefused extends Error {
  constructor(readonly code: "NOT_BUILT" | "NOT_CONNECTED", message: string) { super(message); }
}

export interface LedgerPoster {
  readonly provider: LedgerProvider;
  /** Whether this poster can post at all in this build. */
  readonly built: boolean;
  post(request: PostingRequest): Promise<PostingResult>;
  reverse(request: ReversalRequest): Promise<ReversalResult>;
}

/** QuickBooks Online: an interface only. Clearline does not post to QuickBooks; use the accounting export file. */
export class QboPoster implements LedgerPoster {
  readonly provider = "qbo" as const;
  readonly built = false;
  async post(_request: PostingRequest): Promise<PostingResult> {
    throw new LedgerPostRefused("NOT_BUILT", "Posting to QuickBooks Online is not built. Nothing was posted; use the accounting export file.");
  }
  async reverse(_request: ReversalRequest): Promise<ReversalResult> {
    throw new LedgerPostRefused("NOT_BUILT", "Clearline never posts to QuickBooks Online, so there is nothing to take back there.");
  }
}

/**
 * Xero: a payment is applied to `invoiceId` from the account in its one line; a manual journal is written as a DRAFT
 * (decision 1, 2026-12-08: a person posts it in Xero) with its lines
 * (account = the Xero account code, debit positive, credit negative). Other kinds are not used by the approved rules.
 */
export class XeroPoster implements LedgerPoster {
  readonly provider = "xero" as const;
  readonly built = true;
  constructor(private readonly session: LedgerSession) {}
  async post(r: PostingRequest): Promise<PostingResult> {
    if (r.kind === "payment") {
      if (!r.invoiceId || r.lines.length !== 1) throw new LedgerPostRefused("NOT_BUILT", "A Xero payment needs one invoice and one line.");
      const id = await putPayment(this.session, { invoiceId: r.invoiceId, accountCode: r.lines[0].account, date: r.date, amount: r.lines[0].amount, reference: r.reference }, r.idempotencyKey);
      return { status: "posted", externalId: id, idempotencyKey: r.idempotencyKey };
    }
    if (r.kind === "manual_journal") {
      const { externalId } = await writeDraftJournal(this.session, { narration: r.reference, date: r.date, currency: r.currency, lines: r.lines.map((l) => ({ accountCode: l.account, amount: l.amount, description: l.description })) }, r.idempotencyKey);
      return { status: "posted", externalId, idempotencyKey: r.idempotencyKey };
    }
    throw new LedgerPostRefused("NOT_BUILT", `Clearline does not post Xero ${r.kind.replace("_", " ")}s; the approved rules use payments and manual journals only.`);
  }
  /** Take back one record: a payment is deleted; a manual journal is deleted (draft) or voided (posted). See api.ts. */
  async reverse(r: ReversalRequest): Promise<ReversalResult> {
    if (r.kind === "payment") {
      const ledgerStatus = await deleteXeroPayment(this.session, r.externalId, r.idempotencyKey);
      return { status: "reversed", ledgerStatus, already: false, externalId: r.externalId };
    }
    const j = await reverseXeroJournal(this.session, r.externalId, r.idempotencyKey);
    return { status: "reversed", ledgerStatus: j.status, already: j.already, externalId: r.externalId };
  }
}

/** The poster for a provider. Xero needs a connected session; without one (or for QuickBooks) the poster refuses. */
export function posterFor(provider: LedgerProvider, session?: LedgerSession): LedgerPoster {
  if (provider === "xero" && session) return new XeroPoster(session);
  return provider === "qbo" ? new QboPoster() : new XeroNotConnected();
}

class XeroNotConnected implements LedgerPoster {
  readonly provider = "xero" as const;
  readonly built = false;
  async post(_request: PostingRequest): Promise<PostingResult> {
    throw new LedgerPostRefused("NOT_CONNECTED", "Xero is not connected. Connect it on the Ledger page; nothing was posted.");
  }
  async reverse(_request: ReversalRequest): Promise<ReversalResult> {
    throw new LedgerPostRefused("NOT_CONNECTED", "Xero is not connected. Connect it on the Ledger page; nothing was taken back.");
  }
}
