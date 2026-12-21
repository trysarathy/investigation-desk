/** The start of a calendar day ("2026-11-24") at a fixed offset from UTC, as an instant. */
export function instantOfLocalDay(day: string, utcOffsetMinutes: number): Date {
  const at = new Date(`${day}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== day) throw new RangeError(`"${day}" is not a date`);
  return new Date(at.getTime() - utcOffsetMinutes * 60_000);
}
