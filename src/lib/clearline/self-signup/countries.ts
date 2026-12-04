/**
 * v1/self-serve part A: the countries the sign-up form offers: every ISO 3166-1 alpha-2 code (249), named in British
 * English by the runtime's own ICU data (Intl.DisplayNames). The server accepts only these codes.
 */
export const COUNTRY_CODES = (
  "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC " +
  "CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD " +
  "GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH " +
  "KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW " +
  "MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC " +
  "SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY " +
  "UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW"
).split(" ");

const CODES = new Set(COUNTRY_CODES);
export const isCountryCode = (v: unknown): v is string => typeof v === "string" && CODES.has(v);

/** Every country as { value: code, label: name }, sorted by name. */
export function countryOptions(locale = "en-GB"): { value: string; label: string }[] {
  let name: (c: string) => string = (c) => c;
  try { const d = new Intl.DisplayNames([locale], { type: "region" }); name = (c) => d.of(c) ?? c; } catch { /* codes only */ }
  return COUNTRY_CODES.map((c) => ({ value: c, label: name(c) })).sort((a, b) => a.label.localeCompare(b.label, locale));
}

/** The base currencies Clearline reconciles in (the setup wizard's entity currencies). */
export const BASE_CURRENCIES = ["SGD", "USD", "AED"] as const;
export type BaseCurrency = (typeof BASE_CURRENCIES)[number];

/** Every IANA time zone this runtime knows, plus UTC (the browser's own zone is chosen by default on the form). */
export function timeZoneOptions(): string[] {
  let zones: string[] = [];
  try { zones = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? []; } catch { zones = []; }
  return [...new Set(["UTC", ...zones])].sort();
}

/** Whether `tz` is a time zone this runtime can use (the database checks it again against pg_timezone_names). */
export function isTimeZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || tz.length < 1 || tz.length > 64 || !/^[A-Za-z0-9_+\-/]+$/.test(tz)) return false;
  try { new Intl.DateTimeFormat("en-GB", { timeZone: tz }); return true; } catch { return false; }
}
