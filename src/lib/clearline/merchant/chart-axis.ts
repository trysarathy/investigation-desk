/**
 * v4 M3b (mockup 01-overview, B220): the scale beside "Received by chain" ("0 · 50k · 100k · 150k · 200k") and the day
 * labels under it ("1 Nov · 6 Nov · …"). Pure, no I/O. The scale only places bars; every amount a person reads as a
 * figure stays the exact decimal string elsewhere on the page.
 */

const STEPS = [1, 2, 2.5, 5, 10];

/**
 * Four equal steps from 0 that reach at least `max`, each a round number (1, 2, 2.5 or 5 times a power of ten).
 * Returns [0, s, 2s, 3s, 4s]; with nothing received, [0].
 */
export function niceTicks(max: number, steps = 4): number[] {
  if (!Number.isFinite(max) || max <= 0) return [0];
  const raw = max / steps;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = STEPS.map((k) => k * pow).find((s) => s * steps >= max * (1 - 1e-12)) ?? 10 * pow;
  return Array.from({ length: steps + 1 }, (_, i) => Number((i * step).toPrecision(12)));
}

/** "0", "750", "50k", "2.5k", "1.5M", "2B": short words for the scale. */
export function tickLabel(v: number): string {
  const units: [number, string][] = [[1e9, "B"], [1e6, "M"], [1e3, "k"]];
  for (const [u, w] of units) if (Math.abs(v) >= u) return `${Number((v / u).toPrecision(3))}${w}`;
  return String(Number(v.toPrecision(3)));
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Every fifth day from the 1st, as in the mockup: index into `days` (YYYY-MM-DD) and "6 Nov". */
export function dayTicks(days: readonly string[], every = 5): { index: number; label: string }[] {
  const out: { index: number; label: string }[] = [];
  for (let i = 0; i < days.length; i += every) {
    const [, m, d] = days[i].split("-").map(Number);
    out.push({ index: i, label: `${d} ${MONTHS[m - 1]}` });
  }
  return out;
}
