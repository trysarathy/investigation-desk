/**
 * v4 M3b (mockup 06-wallets-dark "Import CSV", B217): list several wallets, each with its own label, from one CSV file.
 * The file needs a header row with an address column ("address", "wallet" or "wallet address") and a label column
 * ("label" or "name"); any other column (a chain, a note) is ignored, because the address itself says its network
 * (`detectWallet`, the same detector as the paste form, B41). Every row goes through that detector. The whole file is
 * refused when any row has a problem, each problem said with its row number, so what is stored is always exactly the
 * file. The same wallet twice with the same label is counted once; with two labels it is a problem. Read-only: an address is only ever read, never sent to.
 */
import { detectWallet, MAX_WALLETS, type DetectedWallet, type WalletOptions } from "./wallets";

export const WALLET_CSV_MAX_CHARS = 20_000;
export const WALLET_LABEL_MAX = 80;
const ADDRESS_HEADERS = ["address", "wallet", "wallet address", "wallet_address"];
const LABEL_HEADERS = ["label", "name", "wallet label", "wallet_label"];

export interface WalletCsvRow { row: number; label: string; wallet: DetectedWallet }
export interface WalletCsvParse { rows: WalletCsvRow[]; problems: string[]; duplicates: number }

/** One line of a CSV into cells: the separator given, double quotes around a cell, "" inside quotes is one quote. */
export function csvCells(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = "", quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') quoted = false; else cur += c;
    } else if (c === '"' && cur.trim() === "") { cur = ""; quoted = true; } else if (c === sep) { out.push(cur.trim()); cur = ""; } else cur += c;
  }
  out.push(cur.trim());
  return out;
}

const sepOf = (header: string) => (header.includes("\t") ? "\t" : header.split(";").length > header.split(",").length ? ";" : ",");
const norm = (h: string) => h.replace(/^\uFEFF/, "").trim().toLowerCase().replace(/\s+/g, " ");

export function parseWalletCsv(text: string, opts: WalletOptions = {}): WalletCsvParse {
  if (text.length > WALLET_CSV_MAX_CHARS) return { rows: [], problems: [`The file is longer than ${WALLET_CSV_MAX_CHARS.toLocaleString("en-US")} characters; import up to ${MAX_WALLETS} wallets at a time.`], duplicates: 0 };
  const lines = text.split(/\r?\n/);
  const headerAt = lines.findIndex((l) => l.trim() !== "");
  if (headerAt < 0) return { rows: [], problems: ["The file is empty. It needs a header row with address and label, then one wallet per row."], duplicates: 0 };
  const sep = sepOf(lines[headerAt]);
  const header = csvCells(lines[headerAt], sep).map(norm);
  const ai = header.findIndex((h) => ADDRESS_HEADERS.includes(h)), li = header.findIndex((h) => LABEL_HEADERS.includes(h));
  if (ai < 0 || li < 0) {
    const missing = [ai < 0 ? "address" : null, li < 0 ? "label" : null].filter(Boolean).join(" and ");
    return { rows: [], problems: [`The first row needs a column named ${missing}. For example: label,address`], duplicates: 0 };
  }
  const body = lines.slice(headerAt + 1).map((l, i) => ({ line: l, row: headerAt + i + 2 })).filter((x) => x.line.trim() !== "");
  if (!body.length) return { rows: [], problems: ["The file has a header row but no wallets under it."], duplicates: 0 };
  if (body.length > MAX_WALLETS) return { rows: [], problems: [`The file has ${body.length} wallets; import up to ${MAX_WALLETS} at a time.`], duplicates: 0 };
  const rows: WalletCsvRow[] = [], problems: string[] = [];
  const seen = new Map<string, WalletCsvRow>();
  let duplicates = 0;
  for (const { line, row } of body) {
    const cells = csvCells(line, sep);
    const address = cells[ai] ?? "", label = (cells[li] ?? "").replace(/\s+/g, " ").trim();
    if (!address) { problems.push(`Row ${row}: no address.`); continue; }
    if (!label) { problems.push(`Row ${row}: no label. Give each wallet a label, e.g. Treasury – Tron.`); continue; }
    if (label.length > WALLET_LABEL_MAX) { problems.push(`Row ${row}: the label is longer than ${WALLET_LABEL_MAX} characters.`); continue; }
    const w = detectWallet(address, opts);
    if ("message" in w) { problems.push(`Row ${row}: ${w.message}`); continue; }
    const key = `${w.network}:${w.address}`;
    const first = seen.get(key);
    if (first && first.label === label) { duplicates++; continue; }
    if (first) { problems.push(`Row ${row}: the same wallet as row ${first.row} with another label. Keep one row for it.`); continue; }
    const r = { row, label, wallet: w };
    seen.set(key, r);
    rows.push(r);
  }
  return { rows, problems, duplicates };
}
