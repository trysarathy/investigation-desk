/**
 * The clear line (master prompt v3 §8): five evidence nodes on one line. Pure model, no React, so the full rail,
 * the mini rail in table rows, the certificate and tests all read the same states and words.
 *   proven  -> solid azure, check      claimed -> dashed slate, "?"
 *   pending -> hollow ring, says what it waits for      missing -> crimson break, cross
 * State is never carried by colour alone: every node has a glyph and words; the rail has one summary sentence.
 */
export const RAIL_STAGES = [
  { id: "invoice", label: "Invoice" },
  { id: "provider", label: "Provider record" },
  { id: "chain", label: "On-chain transfer" },
  { id: "settlement", label: "Settlement batch" },
  { id: "bank", label: "Bank credit" },
] as const;
export type RailStage = (typeof RAIL_STAGES)[number]["id"];
export type RailState = "proven" | "claimed" | "pending" | "missing";
export type RailInput = readonly { stage: RailStage; state: RailState; waitingFor?: string }[];

export interface RailNode { stage: RailStage; label: string; state: RailState; glyph: "check" | "question" | "ring" | "cross"; words: string }
export interface RailSegment { from: RailStage; to: RailStage; style: "solid" | "dashed" | "break" }
export interface RailModel { nodes: RailNode[]; segments: RailSegment[]; summary: string }

const GLYPH: Record<RailState, RailNode["glyph"]> = { proven: "check", claimed: "question", pending: "ring", missing: "cross" };

export function railModel(input: RailInput): RailModel {
  const byStage = new Map(input.map((n) => [n.stage, n]));
  const nodes: RailNode[] = RAIL_STAGES.map(({ id, label }) => {
    const n = byStage.get(id);
    const state: RailState = n?.state ?? "missing"; // a stage with no record is missing, never assumed proven
    const words = state === "proven" ? "Proven" : state === "claimed" ? "Provider claim only" : state === "missing" ? "Missing"
      : n?.waitingFor ? `Pending: waiting for ${n.waitingFor}` : "Pending";
    return { stage: id, label, state, glyph: GLYPH[state], words };
  });
  const segments: RailSegment[] = nodes.slice(1).map((b, i) => {
    const a = nodes[i];
    const style = a.state === "missing" || b.state === "missing" ? "break" : a.state === "proven" && b.state === "proven" ? "solid" : "dashed";
    return { from: a.stage, to: b.stage, style };
  });
  const proven = nodes.filter((n) => n.state === "proven").length;
  const parts = [proven === nodes.length ? `Clear line: all ${nodes.length} steps proven.` : `Clear line: ${proven} of ${nodes.length} steps proven.`];
  for (const n of nodes) {
    if (n.state === "claimed") parts.push(`${n.label} is a provider claim only.`);
    else if (n.state === "pending") parts.push(`${n.label} is pending.`);
    else if (n.state === "missing") parts.push(`${n.label} is missing.`);
  }
  return { nodes, segments, summary: parts.join(" ") };
}
