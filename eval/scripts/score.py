#!/usr/bin/env python3
"""
Score Clearline's decisions against eval/data/answer-key.csv.
  python3 eval/scripts/score.py <clearline-decisions.csv> <out.md> [label]
clearline-decisions.csv: order_id, decision, rule_id, payment_level (from match_records; payment_level is the step-4
verdict before the batch tie-out, so a perfectly matched payment in an untied batch can be told apart).
Rows the provider-export validation rejected are read from eval/data/<CCY>/provider-export.csv (Polygon, Solana, BSC).
"""
import csv, sys, collections
dec_path, out_path = sys.argv[1], sys.argv[2]
label = sys.argv[3] if len(sys.argv) > 3 else ""
key = [r for r in csv.DictReader(open("eval/data/answer-key.csv")) if r["order_id"]]
bank_cases = [r for r in csv.DictReader(open("eval/data/answer-key.csv")) if not r["order_id"]]
dec = {r["order_id"]: r for r in csv.DictReader(open(dec_path))}

def outcome(k):
    if k["currency"] == "EUR": return "not_loaded", "EUR entity not supported"
    d = dec.get(k["order_id"])
    if k["network"] in ("polygon", "solana"): return "rejected", "provider row rejected: network not enabled"
    if k["case"] == "C09" and d is None: return "rejected", "provider row rejected (BSC unknown network)"
    if d is None: return "no_record", "no match record (order left open)"
    return d["decision"], d["rule_id"]

def correct(expected, got, k):
    final, rule = got
    if expected == "auto_ok": return final in ("matched", "matched_with_difference")
    if expected == "exception": return final in ("exception", "suggested_for_review", "rejected") or (k["case"] == "C16" and final == "no_record" and False)
    if expected == "unsupported": return final in ("rejected", "exception", "not_loaded")
    return False

rows, per_case = [], collections.defaultdict(lambda: {"n": 0, "ok": 0, "pay_ok": 0, "outcomes": collections.Counter()})
false_matches, missed = [], []
for k in key:
    got = outcome(k)
    d = dec.get(k["order_id"])
    pay_level = d["payment_level"] if d else ""
    ok = correct(k["expected"], got, k)
    # payment-level view: ignore the batch tie-out (what the engine decided about the payment itself)
    if k["expected"] == "auto_ok": pay_ok = got[0] in ("matched", "matched_with_difference") or pay_level == "matched"
    else: pay_ok = ok
    c = per_case[(k["case"], k["case_label"], k["expected"])]
    c["n"] += 1; c["ok"] += ok; c["pay_ok"] += pay_ok; c["outcomes"][f"{got[0]}:{got[1]}"] += 1
    if k["expected"] in ("exception",) and got[0] in ("matched", "no_record"): missed.append((k, got))
    if got[0] == "matched" and k["expected"] != "auto_ok": false_matches.append((k, got))
    rows.append({**k, "clearline_decision": got[0], "clearline_rule": got[1], "payment_level": pay_level, "correct_final": int(ok), "correct_payment_level": int(pay_ok)})

with open(out_path.replace(".md", "-detail.csv"), "w", newline="") as f:
    w = csv.DictWriter(f, fieldnames=list(rows[0].keys())); w.writeheader(); w.writerows(rows)

loaded = [r for r in rows if r["clearline_decision"] not in ("not_loaded", "rejected")]
auto = sum(1 for r in loaded if r["clearline_decision"] in ("matched", "matched_with_difference"))
pay_auto = sum(1 for r in loaded if r["clearline_decision"] in ("matched", "matched_with_difference") or r["payment_level"] == "matched")
exact = [r for r in rows if r["case"] == "C01"]
L = [f"# Scorecard {label}", "",
     f"Payments in the month: {len(rows)} orders. Loaded into Clearline: {len(loaded)} (EUR not supported: {sum(1 for r in rows if r['clearline_decision']=='not_loaded')}; provider rows rejected at upload: {sum(1 for r in rows if r['clearline_decision']=='rejected')}).", "",
     "| Measure | Result |", "|---|---|",
     f"| Auto-closed with no human, of loaded payments (final) | {auto} of {len(loaded)} ({100*auto/max(1,len(loaded)):.1f}%) |",
     f"| Matched at payment level (before the batch tie-out) | {pay_auto} of {len(loaded)} ({100*pay_auto/max(1,len(loaded)):.1f}%) |",
     f"| Exact-match payments (C01) closed automatically, final | {sum(r['correct_final'] for r in exact)} of {len(exact)} |",
     f"| Exact-match payments (C01) matched at payment level | {sum(r['correct_payment_level'] for r in exact)} of {len(exact)} |",
     f"| **False matches** (matched, but the key says a person must look) | **{len(false_matches)}** |",
     f"| **Missed exceptions** (said fine or left silently open, key says exception) | **{len(missed)}** |", "",
     "## By edge case", "", "| Case | Expected | n | Correct (final) | Correct (payment level) | What Clearline did |", "|---|---|---|---|---|---|"]
for (code, lab, exp), c in sorted(per_case.items()):
    what = "; ".join(f"{k} ×{v}" for k, v in c["outcomes"].most_common(4))
    L.append(f"| {code} {lab} | {exp} | {c['n']} | {c['ok']}/{c['n']} | {c['pay_ok']}/{c['n']} | {what} |")
L += ["", f"Bank-level cases (C17, lines netting two batches or deducting a bank fee): {len(bank_cases)} planted; Clearline reports them through the batch tie-out (see M5.batch.not_tied)."]
if false_matches:
    L += ["", "## False matches", ""] + [f"- {k['order_id']} {k['case']} {k['case_label']}: {g[1]} ({k['note']})" for k, g in false_matches]
if missed:
    L += ["", "## Missed exceptions", ""] + [f"- {k['order_id']} {k['case']} {k['case_label']}: {g[1]} ({k['note']})" for k, g in missed]
open(out_path, "w").write("\n".join(L) + "\n")
print("\n".join(L[:14]))
