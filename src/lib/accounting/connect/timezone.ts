// Platform plan C2 (POSTING_RULES.md §11.1 P3): the ledger organisation's timezone, and the posting date it gives.
//
// Xero's Organisation endpoint names the timezone with a Windows-style id in capitals, such as
// "SINGAPORESTANDARDTIME" [ASSUMPTION: the format of Xero's Organisation.Timezone field; checked in the Demo Company
// before C3]. Clearline stores the IANA name. An id that is not in this table is kept as unknown, and posting then
// refuses (P3: an unknown timezone goes to a person, never a guessed date).

/** Xero timezone id → IANA timezone. Only ids whose IANA zone is unambiguous. */
export const XERO_TIMEZONES: Readonly<Record<string, string>> = {
  UTC: "UTC",
  SINGAPORESTANDARDTIME: "Asia/Singapore",
  CHINASTANDARDTIME: "Asia/Shanghai",
  TOKYOSTANDARDTIME: "Asia/Tokyo",
  KOREASTANDARDTIME: "Asia/Seoul",
  INDIASTANDARDTIME: "Asia/Kolkata",
  SEASIASTANDARDTIME: "Asia/Bangkok",
  ARABIANSTANDARDTIME: "Asia/Dubai",
  WAUSTRALIASTANDARDTIME: "Australia/Perth",
  AUSEASTERNSTANDARDTIME: "Australia/Sydney",
  NEWZEALANDSTANDARDTIME: "Pacific/Auckland",
  GMTSTANDARDTIME: "Europe/London",
  WEUROPESTANDARDTIME: "Europe/Berlin",
  ROMANCESTANDARDTIME: "Europe/Paris",
  SOUTHAFRICASTANDARDTIME: "Africa/Johannesburg",
  EASTERNSTANDARDTIME: "America/New_York",
  CENTRALSTANDARDTIME: "America/Chicago",
  MOUNTAINSTANDARDTIME: "America/Denver",
  PACIFICSTANDARDTIME: "America/Los_Angeles",
};

/** The IANA timezone of a Xero Organisation.Timezone value, or null when Clearline does not know it. */
export function ianaOfXero(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  return XERO_TIMEZONES[raw.trim().toUpperCase()] ?? null;
}

/**
 * The calendar date (YYYY-MM-DD) of a UTC instant in an IANA timezone: the date a posting carries in the ledger.
 * Throws on an invalid instant or timezone, so a bad value never becomes a guessed date.
 */
export function postingDate(instant: string | Date, timeZone: string): string {
  const d = instant instanceof Date ? instant : new Date(instant);
  if (Number.isNaN(d.getTime())) throw new RangeError("not a valid instant");
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}
