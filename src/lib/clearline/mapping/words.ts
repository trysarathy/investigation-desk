/**
 * B-01 (customer test, 9 Dec 2026): the status words a person maps. The mapping form used to offer only the words in
 * the 20 preview rows, so words that first appear further down ("Overpaid", "Underpaid", "Partially paid") were never
 * mapped and every row holding one was rejected as unmapped_status. The server now reads each column's distinct values
 * across the WHOLE file, and the form proposes a Clearline status for every one of them.
 */

/** The most words a mapping's word list holds and the longest word (mapping.ts ValueMap: at most 100, ≤ 80 characters). */
export const COLUMN_WORDS_MAX = 100;
export const COLUMN_WORD_LENGTH_MAX = 80;

/**
 * Every distinct, trimmed, non-empty value of each column over all `rows`, for the columns that hold a small vocabulary
 * (a status, a network): at most COLUMN_WORDS_MAX values, none longer than COLUMN_WORD_LENGTH_MAX characters, in the
 * order they first appear. A column with more values or longer ones (ids, amounts, dates, references) is left out: it is
 * not a word list, and the form falls back to its preview rows for it.
 */
export function columnWords(headers: readonly string[], rows: readonly { cells: readonly string[] }[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  headers.forEach((h, i) => {
    const seen = new Set<string>();
    for (const r of rows) {
      const v = (r.cells[i] ?? "").trim();
      if (!v || seen.has(v)) continue;
      if (v.length > COLUMN_WORD_LENGTH_MAX || seen.size === COLUMN_WORDS_MAX) return; // not a word list
      seen.add(v);
    }
    if (seen.size) out[h] = [...seen];
  });
  return out;
}

/** Words payment providers commonly use for a status Clearline names differently (a proposal the person confirms). */
export const COMMON_WORDS: Readonly<Record<string, string>> = {
  completed: "paid", complete: "paid", success: "paid", successful: "paid", succeeded: "paid", confirmed: "paid",
  under_paid: "underpaid", over_paid: "overpaid", partial: "partially_paid", part_paid: "partially_paid", processing: "pending",
};

/**
 * A word's proposed target: the person's choice, else the Clearline value it spells ("Partially paid" → partially_paid),
 * else a common provider word for it ("Completed" → paid), else "" (the person must choose). Only a target the field
 * allows is proposed.
 */
export function proposeWord(targets: readonly string[] | undefined, chosen: Readonly<Record<string, string>>, w: string): string {
  if (chosen[w] !== undefined) return chosen[w];
  const k = w.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return targets?.find((t) => t === k) ?? targets?.find((t) => t === COMMON_WORDS[k]) ?? "";
}

/** The word map a mapping saves: every word of the column (whole file) with a target, plus the person's own additions. */
export function proposeWordMap(targets: readonly string[] | undefined, words: readonly string[], chosen: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries([...words.map((w) => [w, proposeWord(targets, chosen, w)] as const), ...Object.entries(chosen)].filter(([, t]) => t));
}
