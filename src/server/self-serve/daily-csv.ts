import "server-only";
import { createHash } from "node:crypto";
import type { Principal } from "../tenant";
import { selfServeDaily } from "./platform";
import { signupsDailyCsvBody } from "@/lib/clearline/self-serve/daily-csv";

/**
 * v4 M3b (B169): the platform console's "Last 30 days" table as a CSV file. Same source as the screen
 * (`selfServeDaily`, which checks the console flag and the platform operator first: anyone else gets 404). Counts only,
 * so the file holds no organisation's data and there is no organisation log to audit it in (B169).
 */
export async function signupsDailyCsv(p: Principal, now = new Date()) {
  const rows = await selfServeDaily(p, 30);
  const body = signupsDailyCsvBody(rows);
  return { body, rows: rows.length, sha256: createHash("sha256").update(body).digest("hex"), fileName: `clearline-signups-daily-${now.toISOString().slice(0, 10)}.csv`, contentType: "text/csv; charset=utf-8" };
}
