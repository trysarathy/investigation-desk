/**
 * The cost waterfall (master prompt v3 §3 WOW 3): invoice amount → provider fee → network fee → FX → expected, then
 * what was received and the signed residual against the tolerance band. Integer minor units only (bigint); the
 * strings come from minorToDecimal, so nothing is rounded.
 */
import { minorToDecimal } from "./logic";

export interface WaterfallStep { kind: "provider_fee" | "network_fee" | "fx" | "other"; label: string; amountMinor: bigint }
export interface WaterfallInput { currency: string; decimals: number; invoiceMinor: bigint; steps: readonly WaterfallStep[]; receivedMinor: bigint; toleranceMinor: bigint;
  /** No tolerance applies (records linked on identifiers): any difference stays open, and no ± band is claimed. */
  noTolerance?: boolean }
export interface WaterfallRow { label: string; kind: "invoice" | WaterfallStep["kind"] | "received"; change: string | null; running: string }
export interface WaterfallModel { rows: WaterfallRow[]; expected: string; residualMinor: bigint; residual: string; tolerance: string; withinTolerance: boolean; sentence: string }

const signed = (v: bigint, d: number): string => (v > 0n ? `+${minorToDecimal(v, d)}` : minorToDecimal(v, d));

export function waterfallModel(i: WaterfallInput): WaterfallModel {
  const d = i.decimals;
  let running = i.invoiceMinor;
  const rows: WaterfallRow[] = [{ label: "Invoice amount", kind: "invoice", change: null, running: minorToDecimal(running, d) }];
  for (const s of i.steps) {
    running += s.amountMinor;
    rows.push({ label: s.label, kind: s.kind, change: signed(s.amountMinor, d), running: minorToDecimal(running, d) });
  }
  const expected = running;
  rows.push({ label: "Received", kind: "received", change: null, running: minorToDecimal(i.receivedMinor, d) });
  const residualMinor = i.receivedMinor - expected;
  const abs = residualMinor < 0n ? -residualMinor : residualMinor;
  const withinTolerance = abs <= i.toleranceMinor;
  const tolerance = i.noTolerance ? "no tolerance" : `±${minorToDecimal(i.toleranceMinor, d)} ${i.currency}`;
  const diff = `Received ${minorToDecimal(abs, d)} ${i.currency} ${residualMinor < 0n ? "less" : "more"} than expected`;
  const sentence = residualMinor === 0n ? "Received exactly what was expected."
    : i.noTolerance ? `${diff}. No tolerance applies on this page, so the difference stays open.`
    : `${diff}, ${withinTolerance ? "inside" : "outside"} the ${tolerance} tolerance.`;
  return { rows, expected: minorToDecimal(expected, d), residualMinor, residual: signed(residualMinor, d), tolerance, withinTolerance, sentence };
}
