/**
 * CompletenessMeter model (master prompt v3 §10 screen 2): "Can I close this month?" from four counts. The percentage
 * floors to one decimal, so it never reads 100.0% while a payment is open or missing data.
 */
export interface CompletenessInput { matchedBySystem: number; approvedByPerson: number; open: number; missingData: number }
export type SegmentKey = "system" | "person" | "open" | "missing";
export interface Segment { key: SegmentKey; label: string; count: number; share: number }
export interface CompletenessModel { total: number; closed: number; canClose: boolean; percentClosed: string; segments: Segment[]; sentence: string }

const fmt = (n: number) => n.toLocaleString("en-US");
const LABELS: Record<SegmentKey, string> = { system: "Matched by system", person: "Approved by a person", open: "Open", missing: "Missing data" };

export function completenessModel(i: CompletenessInput): CompletenessModel {
  const given = { matchedBySystem: i.matchedBySystem, approvedByPerson: i.approvedByPerson, open: i.open, missingData: i.missingData };
  for (const [k, v] of Object.entries(given)) if (!Number.isSafeInteger(v) || v < 0) throw new Error(`${k} must be a whole number ≥ 0`);
  const counts: Record<SegmentKey, number> = { system: i.matchedBySystem, person: i.approvedByPerson, open: i.open, missing: i.missingData };
  const total = i.matchedBySystem + i.approvedByPerson + i.open + i.missingData;
  const closed = i.matchedBySystem + i.approvedByPerson;
  const segments = (Object.keys(LABELS) as SegmentKey[]).map((key) => ({ key, label: LABELS[key], count: counts[key], share: total ? counts[key] / total : 0 }));
  if (total === 0) return { total, closed, canClose: false, percentClosed: "–", segments, sentence: "No payments loaded for this period yet." };
  const tenths = Math.floor((closed * 1000) / total); // integer arithmetic: floor, never round up to 100.0
  const percentClosed = `${Math.floor(tenths / 10)}.${tenths % 10}%`;
  const blockers = [i.open ? `${fmt(i.open)} open` : null, i.missingData ? `${fmt(i.missingData)} missing data` : null].filter(Boolean);
  const canClose = blockers.length === 0;
  const sentence = canClose ? `Ready to close: all ${fmt(total)} payments are matched.` : `Not ready to close: ${blockers.join(" and ")}.`;
  return { total, closed, canClose, percentClosed, segments, sentence };
}
