/**
 * v1/email-access part B: the steps ("units") a sample company is built in, in order, and how the console and the
 * merchant shell name the one in progress ("Day 12 of 30"). Each unit is small (well under the hosting's function
 * time) and idempotent, so the build can stop and resume anywhere. Pure.
 */
import { SAMPLE_PACK_DAY_COUNT, SAMPLE_PACK_ENTITY_IDS, SAMPLE_PACK_TRADE_CASES } from "./pack";

export type SampleUnit =
  | { kind: "setup" }
  | { kind: "day"; day: number; entityId: string }
  | { kind: "writeoffs" }
  | { kind: "assign" }
  | { kind: "exports"; entityId: string }
  | { kind: "trade"; reference: string };

export const SAMPLE_UNITS: readonly SampleUnit[] = [
  { kind: "setup" },
  ...Array.from({ length: SAMPLE_PACK_DAY_COUNT }, (_x, d) => SAMPLE_PACK_ENTITY_IDS.map((entityId) => ({ kind: "day" as const, day: d + 1, entityId }))).flat(),
  { kind: "writeoffs" },
  { kind: "assign" },
  ...SAMPLE_PACK_ENTITY_IDS.map((entityId) => ({ kind: "exports" as const, entityId })),
  ...SAMPLE_PACK_TRADE_CASES.map((reference) => ({ kind: "trade" as const, reference })),
];
export const SAMPLE_UNITS_TOTAL = SAMPLE_UNITS.length;

/** What the build is doing at `unitsDone` (the next unit), in plain words. */
export function sampleProgressLabel(unitsDone: number): string {
  if (unitsDone >= SAMPLE_UNITS_TOTAL) return "Ready";
  const u = SAMPLE_UNITS[Math.max(0, unitsDone)];
  switch (u.kind) {
    case "setup": return "Setting up entities and bank accounts";
    case "day": return `Day ${u.day} of ${SAMPLE_PACK_DAY_COUNT}`;
    case "writeoffs": return "Write-offs and approvals";
    case "assign": return "Assigning exceptions";
    case "exports": return "Month-end and evidence packs";
    case "trade": return "Trade cases";
  }
}

/** fix/sample-company-server-build: a recorded failure's reason code in plain words (the code only: never a message). */
export function sampleFailureReason(code: string): string {
  if (code === "PROVISIONING_NOT_CONFIGURED") return "the provisioning login is not configured on this deployment";
  if (code === "ACCESS_DENIED") return "the operator who created it is no longer a platform operator";
  return `a step failed (${code})`;
}
/** "Preparation stopped at step 1 of 98: …" for the merchant shell and the platform console. */
export const sampleFailureText = (unitsDone: number, code: string) => `Preparation stopped at step ${unitsDone + 1} of ${SAMPLE_UNITS_TOTAL}: ${sampleFailureReason(code)}.`;
