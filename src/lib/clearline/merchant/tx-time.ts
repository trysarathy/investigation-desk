/**
 * v4 M3b (mockup 02-transactions-dark): the Transactions "Time" column. The time a payment was received (its earliest
 * transfer's block time), shown in the entity's local time at its fixed UTC offset (the engine's merchant day), e.g.
 * "1 Dec 10:14:22". The header names the offset when every row shown shares one ("Time (GMT+8)").
 * Pure: formats from the stored ISO instant and offset only.
 */
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The earliest of the transfer times (ISO instants), or null when there is none or none parses. */
export function earliestTime(times: readonly string[]): string | null {
  let best: number | null = null;
  for (const t of times) { const ms = Date.parse(t); if (Number.isFinite(ms) && (best === null || ms < best)) best = ms; }
  return best === null ? null : new Date(best).toISOString();
}

/** "GMT+8", "GMT+5:30", "GMT-3", or "UTC" for a zero offset. */
export function offsetLabel(minutes: number): string {
  if (minutes === 0) return "UTC";
  const a = Math.abs(minutes), h = Math.floor(a / 60), m = a % 60;
  return `GMT${minutes < 0 ? "-" : "+"}${h}${m ? `:${String(m).padStart(2, "0")}` : ""}`;
}

/** "1 Dec 10:14:22" at the offset; the year is left out as in the mockup (it is in the title text). */
export function localTimeText(iso: string, minutes: number): string {
  const d = new Date(Date.parse(iso) + minutes * 60_000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
}

/** v4 M3b (mockup 04-reconciliation-dark, B204): "1 Dec 10:14" at the offset, the workbench's narrower Time column. */
export function localMinuteText(iso: string, minutes: number): string {
  return localTimeText(iso, minutes).slice(0, -3);
}

/** "23 Oct" at the offset: a day without the year (the title text has it). */
export function localDayText(iso: string, minutes: number): string {
  const d = new Date(Date.parse(iso) + minutes * 60_000);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/** Full text for the hover title: "2026-12-01 10:14:22 GMT+8 (02:14:22 UTC)". */
export function timeTitle(iso: string, minutes: number): string {
  const local = new Date(Date.parse(iso) + minutes * 60_000).toISOString().replace("T", " ").slice(0, 19);
  return minutes === 0 ? `${local} UTC` : `${local} ${offsetLabel(minutes)} (${iso.slice(11, 19)} UTC)`;
}

/** "Time (GMT+8)" when every row shown has the same offset, else "Time" (each cell then names its own offset). */
export function timeHeader(offsets: readonly (number | null)[]): string {
  const set = new Set(offsets.filter((o): o is number => o !== null));
  return set.size === 1 ? `Time (${offsetLabel([...set][0])})` : "Time";
}

/**
 * B387: true when the rows shown are in more than one UTC offset (entities in different time zones). The header then
 * cannot name one zone, so each cell names its own ("8 Dec 05:57:39 GMT+4"); otherwise a list that is newest first
 * by the instant reads out of order in local times, with nothing on screen saying why.
 */
export function mixedOffsets(offsets: readonly (number | null)[]): boolean {
  return new Set(offsets.filter((o): o is number => o !== null)).size > 1;
}

/**
 * B288 (mockup 02-transactions-dark lists "1 Dec 10:14:22" first, then earlier): the Transactions list is newest first
 * by the time its Time column shows (the earliest transfer's block time). A payment with no final transfer yet has no
 * time and goes last; equal times keep a stable order, the higher invoice number first. Returns a new array.
 */
export function newestFirst<T>(items: readonly T[], timeOf: (x: T) => string | null, idOf: (x: T) => string): T[] {
  const ms = new Map<T, number>();
  for (const x of items) { const t = timeOf(x); const v = t === null ? NaN : Date.parse(t); ms.set(x, Number.isFinite(v) ? v : -Infinity); }
  return [...items].sort((a, b) => (ms.get(a) === ms.get(b) ? 0 : ms.get(b)! > ms.get(a)! ? 1 : -1) || (idOf(a) < idOf(b) ? 1 : idOf(a) > idOf(b) ? -1 : 0));
}
