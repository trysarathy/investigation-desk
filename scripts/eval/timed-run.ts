/**
 * v3 first timed run. Builds the synthetic month (fictional data, labelled), runs the matching engine in-process for
 * each entity, and scores it against ground truth.
 *
 * WHAT THIS MEASURES: in-process engine time only. It EXCLUDES file upload and parsing, the database, and live chain
 * reads. It is NOT the replay set of real public transfers: that set waits on founder decision F4 and on network
 * access to a chain data provider. Numbers here are about synthetic data and must be reported as such.
 *
 *   npm run eval:timed-run            -> JSON on stdout
 *   npm run eval:timed-run -- --small -> the small preset
 *   npm run eval:timed-run -- --bench -> the 5,000-payment, 50-customer benchmark (master prompt §11), with a per-scenario table
 */
import { performance } from "node:perf_hooks";
import { merchant } from "../../src/lib/clearline";
import { SYNTHETIC_LABEL, TARGET_POLICY, benchWorld, computeTruth, monthWorld, scoreByScenario, scoreRun, smallWorld, toReconcileInput, wilson, type ScoredRecord } from "../../src/lib/clearline/synthetic";

const small = process.argv.includes("--small");
const bench = process.argv.includes("--bench");
const t0 = performance.now();
const world = small ? smallWorld() : bench ? benchWorld() : monthWorld();
const tBuilt = performance.now();
const truth = computeTruth(world, TARGET_POLICY);

const records: ScoredRecord[] = [];
let firstResultMs = Number.NaN;
const perEntityMs: number[] = [];
const tEngine = performance.now();
for (const e of world.entitySpecs) {
  const input = toReconcileInput(world, e.id);
  const s = performance.now();
  const result = merchant.reconcile(input);
  perEntityMs.push(performance.now() - s);
  if (Number.isNaN(firstResultMs)) firstResultMs = performance.now() - tEngine;
  records.push(...(result.records as unknown as ScoredRecord[]));
}
const engineMs = performance.now() - tEngine;
const score = scoreRun(truth, records);
// v3 Step 3: one sentence + band per record; a "confident wrong" is High/Medium on an order the truth keeps open.
const truthOf = new Map(truth.orders.map((o) => [o.orderId, o.decision]));
const bands = { High: 0, Medium: 0, Low: 0 };
let missingSentence = 0, confidentWrong = 0, lowWithoutEvidence = 0;
for (const r of records) {
  const e = merchant.explainMatch(r as unknown as merchant.MatchRecord);
  bands[e.band]++;
  if (!e.sentence.includes(r.orderId)) missingSentence++;
  if (e.band === "Low" && !e.wouldDecide) lowWithoutEvidence++;
  const t = truthOf.get(r.orderId);
  if (e.band !== "Low" && t && t !== "not_evaluated" && t !== "matched" && t !== "matched_with_difference") confidentWrong++;
}
const r1 = (n: number) => Math.round(n * 10) / 10;

process.stdout.write(JSON.stringify({
  label: SYNTHETIC_LABEL,
  scope: "in-process engine on the synthetic month; excludes upload, database and chain reads; NOT the replay set (blocked on F4)",
  preset: small ? "small" : bench ? "bench-5000" : "month",
  customers: world.customers.length,
  policy: "TARGET_POLICY",
  entities: world.entitySpecs.length,
  timing: { buildWorldMs: r1(tBuilt - t0), timeToFirstResultMs: r1(firstResultMs), engineTotalMs: r1(engineMs), perEntityMs: perEntityMs.map(r1) },
  explanations: { bands, missingSentence, confidentWrong, lowWithoutEvidence },
  score: { ...score, autoMatchRate: Number.isNaN(score.autoMatchRate) ? null : Math.round(score.autoMatchRate * 10000) / 10000, disagreements: score.disagreements.slice(0, 20), disagreementCount: score.disagreements.length },
  autoMatchRate95: wilson(score.autoMatchedClosable, score.closableByTruth),
  byScenario: Object.fromEntries(Object.entries(scoreByScenario(truth, records)).sort().map(([k, v]) => [k, { ...v, agreement95: wilson(v.decisionAgreement, v.orders) }])),
}, null, 2) + "\n");
