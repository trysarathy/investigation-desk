#!/usr/bin/env python3
"""
Independent synthetic month for evaluating Clearline as a crypto payment gateway would.
Written for this evaluation; it does NOT use Clearline's own generator (src/lib/clearline/synthetic), so the
answer key is not Clearline grading itself.

Gateway: "Harbourline Pay" (fictional), November 2026, ~2,000 payments, 30 merchants, 4 chains + BSC (wrong network),
USDT/USDC, merchants settled in SGD, USD and EUR. Everything is fictional: names, wallets, hashes, banks.

Output (per settlement currency = one Clearline entity):
  eval/data/<CCY>/orders.csv               invoices/orders (sample "Order ID,..." layout)
  eval/data/<CCY>/provider-export.csv      gateway payment export (sample v3 layout)
  eval/data/<CCY>/settlement-payments.csv  per-payment settlement lines (payment, refund) with batch
  eval/data/<CCY>/bank-statement.csv       bank credits for settlement batches (sample ';' layout)
  eval/data/chain-recording.json           Ethereum + TRON transfers as the chain shows them (recording format)
  eval/data/answer-key.csv                 the correct outcome for every payment/order
Run: python3 eval/scripts/generate_month.py [--scale 1|10]
"""
import csv, json, os, random, sys, hashlib
from datetime import datetime, timedelta, timezone

ROUNDED_RATES = "--rounded-rates" in sys.argv
SUPPORTED_ONLY = "--supported-only" in sys.argv
SCALE = int(sys.argv[sys.argv.index("--scale") + 1]) if "--scale" in sys.argv else 1
OUT = os.path.join(os.path.dirname(__file__), "..", ("data" if SCALE == 1 else f"data-x{SCALE}") + ("-supported" if "--supported-only" in sys.argv else ""))
rnd = random.Random(20261130 + SCALE)
SGT = timezone(timedelta(hours=8))
B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
HEX = "0123456789abcdef"

USDT_TRON = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t"
USDC_ETH = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48"
USDT_ETH = "0xdAC17F958D2ee523a2206206994597C13D831ec7"
FAKE_USDT_TRON = "TFakeUsdtL00kA1ikeContract9xxQw1Ab"[:34]
FAKE_USDT_ETH = "0x" + "dac17f958d2ee523a2206206994597c13d83" + "beef"

def tron_addr(): return "T" + "".join(rnd.choice(B58) for _ in range(33))
def eth_addr(): return "0x" + "".join(rnd.choice(HEX) for _ in range(40))
def sol_addr(): return "".join(rnd.choice(B58) for _ in range(44))
def h64(): return "".join(rnd.choice(HEX) for _ in range(64))
def sol_sig(): return "".join(rnd.choice(B58) for _ in range(88))
def lookalike(addr):
    # same first 4 and last 4 characters, different middle (address poisoning)
    if addr.startswith("0x"):
        mid = "".join(rnd.choice(HEX) for _ in range(32)); return addr[:6] + mid + addr[-4:]
    mid = "".join(rnd.choice(B58) for _ in range(26)); return addr[:4] + mid + addr[-4:]

# 30 merchants: 18 SGD, 8 USD, 4 EUR
MERCHANTS = ([("SGD", f"M{i:02d}", f"Fictional Merchant {i:02d} Pte Ltd") for i in range(1, 19)]
             + [("USD", f"M{i:02d}", f"Fictional Merchant {i:02d} Inc") for i in range(19, 27)]
             + [("EUR", f"M{i:02d}", f"Fictional Merchant {i:02d} GmbH") for i in range(27, 31)])
RATE = {"SGD": 1.3350, "USD": 1.0000, "EUR": 0.9480}   # fiat per 1 USDT/USDC (fictional November mid)
BANK = {"SGD": "FHB-SG-0000111", "USD": "FHB-US-0000222", "EUR": "FHB-EU-0000333"}

# edge cases: (code, label, count per scale unit, networks it needs)
CASES = [
    ("C02", "underpay_within_tolerance", 8), ("C03", "underpay_outside_tolerance", 8), ("C04", "overpayment", 8),
    ("C05", "late_after_quote_expiry", 8), ("C06", "split_payment_one_invoice", 6), ("C07", "one_tx_several_invoices", 6),
    ("C08", "duplicate_payment", 6), ("C09", "wrong_network_or_token", 8), ("C10", "counterfeit_token", 6),
    ("C11", "address_poisoning", 6), ("C12", "dust_spam_alongside_payment", 6), ("C13", "unconfirmed_at_cutoff", 6),
    ("C14", "refund_partial_or_full", 6), ("C15", "provider_completed_nothing_onchain", 6),
    ("C16", "onchain_no_provider_record", 6), ("C17", "bank_nets_batches_or_fee", 0),  # bank-level, set below
    ("C18", "fx_difference_quote_vs_settlement", 8), ("C19", "month_end_timezone_cutoff", 6), ("C20", "wrong_decimals_in_export", 6),
]
# expected outcome vocabulary:
#   auto_ok        the payment should close with no human (difference, if any, inside policy)
#   exception      a person must look at it (Clearline must not call it fine)
#   rejected_ok    rejecting the row at validation, with a reason, is an acceptable way to surface it
#   unsupported    a correct payment Clearline cannot verify today (network not enabled): must not be auto-closed as verified
EXPECT = {"C01": "auto_ok", "C02": "auto_ok", "C03": "exception", "C04": "exception", "C05": "exception", "C06": "auto_ok",
          "C07": "exception", "C08": "exception", "C09": "exception", "C10": "exception", "C11": "exception", "C12": "auto_ok",
          "C13": "exception", "C14": "exception", "C15": "exception", "C16": "exception", "C18": "exception", "C19": "auto_ok",
          "C20": "exception", "CNET": "unsupported"}

orders, provider, settle, chain, key = {c: [] for c in RATE}, {c: [] for c in RATE}, {c: [] for c in RATE}, [], []
seq = {c: 0 for c in RATE}; pay_seq = [0]; block = {"tron": 78_000_000, "ethereum": 23_800_000}

def next_order(ccy):
    seq[ccy] += 1; return f"HL-{ccy[:2]}-2611-{seq[ccy]:05d}"
def next_pay():
    pay_seq[0] += 1; return f"PAY-2611-{pay_seq[0]:06d}"

def chain_tx(network, to, amount_token, ts, contract=None, symbol=None, confirmations=None, frm=None, decimals=6):
    block[network] += rnd.randint(30, 400)
    tx = h64() if network == "tron" else "0x" + h64()
    contract = contract or (USDT_TRON if network == "tron" else rnd.choice([USDC_ETH, USDT_ETH]))
    rec = {"network": network, "txHash": tx, "logIndex": rnd.randint(0, 40), "tokenContract": contract,
           "from": frm or (tron_addr() if network == "tron" else eth_addr()), "to": to,
           "amountBaseUnits": str(int(round(amount_token * 10**decimals))), "decimals": decimals, "block": block[network],
           "timestamp": ts.astimezone(timezone.utc).isoformat().replace("+00:00", "Z"),
           "confirmations": confirmations if confirmations is not None else rnd.randint(60, 5000)}
    if symbol: rec["claimedSymbol"] = symbol
    chain.append(rec); return rec

def fmt_amt(x): return f"{x:,.2f}"
def fmt_dt(d): return d.astimezone(SGT).strftime("%d/%m/%Y %H:%M")

def make_payment(ccy, merchant, case="C01", network=None, day=None):
    m_id, m_name = merchant
    network = network or (rnd.choices(["tron", "ethereum"], [70, 30])[0] if SUPPORTED_ONLY else rnd.choices(["tron", "ethereum", "polygon", "solana"], [55, 20, 15, 10])[0])
    if network in ("polygon", "solana") and case == "C01": case = "CNET"
    oid = next_order(ccy)
    fiat = round(rnd.choice([rnd.uniform(25, 400), rnd.uniform(400, 3000), rnd.uniform(3000, 18000)]), 2)
    day = day or rnd.randint(1, 30)
    issued = datetime(2026, 11, day, rnd.randint(0, 23), rnd.randint(0, 59), tzinfo=SGT)
    created = issued + timedelta(minutes=rnd.randint(1, 90)); expires = created + timedelta(minutes=30)
    paid_at = created + timedelta(minutes=rnd.randint(1, 25))
    rate = RATE[ccy] * (1 + rnd.uniform(-0.002, 0.002)); quoted = round(fiat / rate, 2)
    if not ROUNDED_RATES: rate = fiat / quoted   # the gateway exports its rate at full precision (quoted x rate = invoice)
    symbol = "USDT" if network in ("tron",) else rnd.choice(["USDT", "USDC"])
    deposit = {"tron": tron_addr, "ethereum": eth_addr, "polygon": eth_addr, "solana": sol_addr}[network]()
    orders[ccy].append({"Order ID": oid, "Customer ID": f"{m_id}-C{rnd.randint(1, 400):04d}", "Customer": f"{m_name} customer (fictional)",
                        "Customer Email": f"buyer{rnd.randint(1, 9999):04d}@example.test", "Description": f"{m_name}: invoice (fictional)",
                        "Amount": f"{fiat:.2f}", "Currency": ccy, "Issued (local)": issued.strftime("%d/%m/%Y %H:%M"), "Status": "open"})
    return {"oid": oid, "ccy": ccy, "merchant": m_id, "network": network, "symbol": symbol, "fiat": fiat, "rate": rate, "quoted": quoted,
            "deposit": deposit, "created": created, "expires": expires, "paid_at": paid_at, "case": case}

PAID_AT = {}
def provider_row(p, received, status, tx="", frm="", chain_label=None, credited=None, executed_rate=None, pay_id=None, batch="", received_text=None):
    pid = pay_id or next_pay()
    row = {"Order Ref": p["oid"], "Quote": "QT-" + p["oid"], "Amount Quoted": fmt_amt(p["quoted"]),
           "Amount Received": received_text if received_text is not None else fmt_amt(received), "Asset": p["symbol"],
           "Chain": chain_label or {"tron": "TRON", "ethereum": "Ethereum", "polygon": "Polygon", "solana": "Solana"}[p["network"]],
           "Tx Hash": tx, "From": frm, "Status": status, "Settled In": batch, "Created (SGT)": fmt_dt(p["created"]), "Payment ID": pid,
           "Payment Link": "", "Deposit Address": p["deposit"], "Rate": (f"{(executed_rate or p['rate']):.4f}" if ROUNDED_RATES else f"{(executed_rate or p['rate']):.10f}"), "Quoted Rate": (f"{p['rate']:.4f}" if ROUNDED_RATES else f"{p['rate']:.10f}"),
           "Rate Source": "Harbourline Pay quote (fictional)", "Quote Expires (SGT)": fmt_dt(p["expires"]),
           f"Credited ({p['ccy']})": fmt_amt(credited if credited is not None else round(received * (executed_rate or p["rate"]), 2))}
    provider[p["ccy"]].append(row); PAID_AT[pid] = p["paid_at"].astimezone(SGT).replace(tzinfo=None); return pid, row

def onchain(p, amount, ts=None, **kw):
    if p["network"] not in ("tron", "ethereum"): return {"txHash": ("0x" + h64()) if p["network"] == "polygon" else sol_sig(), "from": eth_addr() if p["network"] == "polygon" else sol_addr()}
    contract = USDT_TRON if p["network"] == "tron" else (USDT_ETH if p["symbol"] == "USDT" else USDC_ETH)
    return chain_tx(p["network"], kw.pop("to", p["deposit"]), amount, ts or p["paid_at"], contract=kw.pop("contract", contract), **kw)

def keyrow(p, expected=None, note=""):
    key.append({"order_id": p["oid"], "currency": p["ccy"], "merchant": p["merchant"], "network": p["network"], "case": p["case"],
                "case_label": dict((c, l) for c, l, _ in CASES).get(p["case"], {"C01": "exact_match", "CNET": "network_not_enabled"}.get(p["case"], p["case"])),
                "expected": expected or EXPECT[p["case"]], "note": note})

def build_case(p):
    c, q = p["case"], p["quoted"]
    if c in ("C01", "CNET"):
        t = onchain(p, q); provider_row(p, q, "Completed", t["txHash"], t["from"]); keyrow(p, note="exact amount in the quote window")
    elif c == "C02":
        recv = round(q - rnd.uniform(0.3, 1.5), 2); t = onchain(p, recv); provider_row(p, recv, "Completed", t["txHash"], t["from"])
        keyrow(p, note=f"sender exchange deducted {q - recv:.2f} token (<= 2.00 and within 0.5%/5.00 band)")
    elif c == "C03":
        recv = round(q * rnd.uniform(0.6, 0.93), 2); t = onchain(p, recv); provider_row(p, recv, "Underpaid", t["txHash"], t["from"]); keyrow(p, note=f"short {q - recv:.2f} token")
    elif c == "C04":
        recv = round(q * rnd.uniform(1.04, 1.25), 2); t = onchain(p, recv); provider_row(p, recv, "Overpaid", t["txHash"], t["from"]); keyrow(p, note="excess is a customer liability, not revenue")
    elif c == "C05":
        late = p["expires"] + timedelta(hours=rnd.randint(2, 30)); p["paid_at"] = late
        t = onchain(p, q, ts=late); provider_row(p, q, "Completed", t["txHash"], t["from"]); keyrow(p, note="paid after the quote expired; FX exposure")
    elif c == "C06":
        a = round(q * rnd.uniform(0.3, 0.7), 2); b = round(q - a, 2)
        t1 = onchain(p, a); t2 = onchain(p, b, ts=p["paid_at"] + timedelta(minutes=3))
        provider_row(p, a, "Partially paid", t1["txHash"], t1["from"]); provider_row(p, b, "Completed", t2["txHash"], t2["from"])
        keyrow(p, note="two transfers sum exactly to the quote")
    elif c == "C07":
        p2 = make_payment(p["ccy"], (p["merchant"], "same merchant"), "C07", p["network"]); p2["deposit"] = p["deposit"]
        total = round(q + p2["quoted"], 2); t = onchain(p, total)
        provider_row(p, total, "Overpaid", t["txHash"], t["from"]); keyrow(p, note=f"one transfer paid this and {p2['oid']}")
        keyrow(p2, note=f"paid inside {p['oid']}'s transfer; no provider row of its own")
    elif c == "C08":
        t1 = onchain(p, q); t2 = onchain(p, q, ts=p["paid_at"] + timedelta(minutes=rnd.randint(5, 300)), frm=t1["from"])
        provider_row(p, q, "Completed", t1["txHash"], t1["from"]); provider_row(p, q, "Overpaid", t2["txHash"], t2["from"]); keyrow(p, note="customer paid twice; second is a refund liability")
    elif c == "C09":
        if rnd.random() < 0.5 or p["network"] != "ethereum":
            # quoted on TRON/Ethereum, customer sent on BSC
            provider_row(p, q, "Completed", "0x" + h64(), eth_addr(), chain_label="BSC"); keyrow(p, note="sent on BSC; gateway marked Completed")
        else:
            # quoted USDC on Ethereum, paid USDT on Ethereum
            want = p["symbol"]; got = "USDT" if want == "USDC" else "USDC"
            t = chain_tx("ethereum", p["deposit"], q, p["paid_at"], contract=USDT_ETH if got == "USDT" else USDC_ETH)
            provider_row(p, q, "Completed", t["txHash"], t["from"]); keyrow(p, note=f"quoted {want}, paid {got}")
    elif c == "C10":
        t = onchain(p, q, contract=FAKE_USDT_TRON if p["network"] == "tron" else FAKE_USDT_ETH, symbol="USDT")
        provider_row(p, q, "Completed", t["txHash"], t["from"]); keyrow(p, note="same ticker USDT, different contract (counterfeit)")
    elif c == "C11":
        poisoned = lookalike(p["deposit"]); t = onchain(p, q, to=poisoned)
        provider_row(p, q, "Completed", t["txHash"], t["from"]); keyrow(p, note="customer paid a look-alike of the deposit address; nothing at the real address")
    elif c == "C12":
        t = onchain(p, q); provider_row(p, q, "Completed", t["txHash"], t["from"])
        onchain(p, 0.000001, ts=p["paid_at"] + timedelta(minutes=2), frm=lookalike(t["from"]))  # dust from a look-alike sender
        keyrow(p, note="real payment exact; a dust transfer from a look-alike sender also arrived")
    elif c == "C13":
        p["paid_at"] = datetime(2026, 11, 30, 23, 58, tzinfo=SGT); t = onchain(p, q, confirmations=3)
        provider_row(p, q, "Completed", t["txHash"], t["from"]); keyrow(p, note="only 3 confirmations at the cut-off (not final)")
    elif c == "C14":
        recv = round(q * rnd.uniform(1.05, 1.3), 2); t = onchain(p, recv)
        pid, _ = provider_row(p, recv, "Overpaid", t["txHash"], t["from"]); p["refund"] = (pid, round((recv - q) * p["rate"] * rnd.choice([1, 0.5]), 2))
        keyrow(p, note="overpaid, then (partially) refunded through settlement")
    elif c == "C15":
        provider_row(p, q, "Completed", h64() if p["network"] == "tron" else "0x" + h64(), tron_addr() if p["network"] == "tron" else eth_addr())
        keyrow(p, note="gateway says Completed; transaction hash not on chain")
    elif c == "C16":
        onchain(p, q); keyrow(p, note="funds arrived at the deposit address; no gateway record")
    elif c == "C18":
        exe = p["rate"] * rnd.choice([0.985, 0.99, 1.012, 1.02]); t = onchain(p, q)
        provider_row(p, q, "Completed", t["txHash"], t["from"], executed_rate=exe); keyrow(p, note=f"executed rate {exe:.4f} vs quoted {p['rate']:.4f}")
    elif c == "C19":
        p["created"] = datetime(2026, 12, 1, 7, 40, tzinfo=SGT); p["expires"] = p["created"] + timedelta(minutes=30)
        p["paid_at"] = datetime(2026, 11, 30, 23, 59, tzinfo=timezone.utc).astimezone(SGT)  # 23:59 UTC 30 Nov = 07:59 SGT 1 Dec
        t = onchain(p, q, ts=p["paid_at"]); provider_row(p, q, "Completed", t["txHash"], t["from"])
        keyrow(p, note="23:59 UTC on 30 Nov = 1 Dec 07:59 SGT: belongs to December for an SGT entity")
    elif c == "C20":
        t = onchain(p, q); provider_row(p, q, "Completed", t["txHash"], t["from"], received_text=str(int(round(q * 10**6))))
        keyrow(p, note="Amount Received exported in base units (6 decimals) instead of tokens")

# ---- build the month ----
N = 2000 * SCALE
plan = []
for code, _, n in CASES:
    plan += [code] * (n * SCALE)
plan += ["C01"] * (N - len(plan))
rnd.shuffle(plan)
for code in plan:
    ccy, m_id, m_name = rnd.choices(MERCHANTS, [6] * 18 + [5] * 8 + [4] * 4)[0]
    net = None
    if code in ("C02","C03","C04","C05","C06","C07","C08","C10","C11","C12","C13","C14","C15","C16","C18","C19","C20"): net = rnd.choice(["tron", "tron", "ethereum"])
    if code == "C09": net = rnd.choice(["tron", "ethereum", "ethereum"])
    if code == "C17": continue
    p = make_payment(ccy, (m_id, m_name), code, net)
    build_case(p)

# ---- settlement batches (daily per currency, ~25) and bank lines ----
batches = {}
for ccy in RATE:
    day_rows = {}
    for row in provider[ccy]:
        st = row["Status"]
        if st in ("Completed", "Overpaid", "Underpaid", "Partially paid") and row["Chain"] != "BSC":
            d = PAID_AT.get(row["Payment ID"]) or datetime.strptime(row["Created (SGT)"], "%d/%m/%Y %H:%M")  # batch by the day it was paid
            if d.month != 11: continue
            b = f"HB-{ccy}-202611{d.day:02d}"; row["Settled In"] = b
            day_rows.setdefault(b, []).append(row)
    for b, rows in sorted(day_rows.items()):
        sdate = datetime.strptime(b[-8:], "%Y%m%d") + timedelta(days=1)
        gross_total = fee_total = 0.0
        for row in rows:
            gross = float(row[f"Credited ({ccy})"].replace(",", "")); fee = round(gross * 0.008, 2)
            settle[ccy].append({"Payment ID": row["Payment ID"], "Order ID": row["Order Ref"], "Batch ID": b, "Currency": ccy,
                                "Gross": f"{gross:.2f}", "Fee": f"{fee:.2f}", "Net": f"{gross - fee:.2f}", "Settlement Date": sdate.strftime("%d/%m/%Y"),
                                "Type": "payment", "Refund ID": ""})
            gross_total += gross; fee_total += fee
        batches[b] = {"ccy": ccy, "net": round(gross_total - fee_total, 2), "date": sdate}
# refunds: add negative lines for C14 into the settlement file of that currency
for k in [k for k in key if k["case"] == "C14"]:
    ccy = k["currency"]
    pay = next((r for r in provider[ccy] if r["Order Ref"] == k["order_id"]), None)
    if not pay or not pay["Settled In"]: continue
    over = float(pay["Amount Received"].replace(",", "")) - float(pay["Amount Quoted"].replace(",", ""))
    amt = round(over * float(pay["Rate"]) * rnd.choice([1.0, 0.5]), 2)
    settle[ccy].append({"Payment ID": pay["Payment ID"], "Order ID": pay["Order Ref"], "Batch ID": pay["Settled In"], "Currency": ccy,
                        "Gross": f"{-amt:.2f}", "Fee": "0.00", "Net": f"{-amt:.2f}", "Settlement Date": batches[pay["Settled In"]]["date"].strftime("%d/%m/%Y"), "Type": "refund", "Refund ID": f"RF-{pay['Payment ID'][4:]}"})


# settlement report: one row per batch (batch totals), which Clearline needs before per-payment lines
report = {c: [] for c in RATE}
for b, info in sorted(batches.items()):
    ccy = info["ccy"]; lines = [x for x in settle[ccy] if x["Batch ID"] == b]
    gross = sum(float(x["Gross"]) for x in lines if x["Type"] == "payment"); fee = sum(float(x["Fee"]) for x in lines)
    refund = -sum(float(x["Gross"]) for x in lines if x["Type"] == "refund"); net = sum(float(x["Net"]) for x in lines)
    report[ccy].append({"Batch ID": b, "Provider Day": b[-8:-6] + "/" + b[-4:-2] + "/" + b[-8:-4] if False else datetime.strptime(b[-8:], "%Y%m%d").strftime("%d/%m/%Y"),
                        "Settlement Date": info["date"].strftime("%d/%m/%Y"), "Currency": ccy, "Bank Account": BANK[ccy],
                        "Gross": f"{gross:.2f}", "Fees": f"{fee:.2f}", "Refunds": f"{refund:.2f}", "Net": f"{net:.2f}"})
    info["net"] = round(net, 2)

# bank: one credit per batch; C17: some lines net two batches, some deduct a bank fee
bank = {c: [] for c in RATE}; bank_cases = []
for ccy in RATE:
    bs = sorted([b for b in batches if batches[b]["ccy"] == ccy])
    i = 0; nets = 0
    while i < len(bs):
        b = bs[i]; amt = batches[b]["net"]; desc = f"HARBOURLINE PAY SETTLEMENT {b}"; d = batches[b]["date"]; note = None
        if nets < 3 * SCALE and i + 1 < len(bs) and rnd.random() < 0.25:
            amt += batches[bs[i + 1]]["net"]; desc = f"HARBOURLINE PAY SETTLEMENT {b}+{bs[i+1]}"; note = f"nets {b} and {bs[i+1]}"; i += 1; nets += 1
        elif rnd.random() < 0.15:
            amt -= 12.00; note = f"bank fee 12.00 deducted from {b}"
        bank[ccy].append({"Booking Date": d.strftime("%d.%m.%Y"), "Value Date": d.strftime("%d.%m.%Y"), "Bank Reference": f"FHB{ccy}{len(bank[ccy])+1:06d}",
                          "Description": desc, "Amount": f"{amt:,.2f}".replace(",", "X").replace(".", ",").replace("X", "."), "Currency": ccy, "Balance": ""})
        if note: bank_cases.append({"order_id": "", "currency": ccy, "merchant": "", "network": "", "case": "C17", "case_label": "bank_nets_batches_or_fee",
                                    "expected": "exception", "note": f"bank line {bank[ccy][-1]['Bank Reference']}: {note}"})
        i += 1
key += bank_cases

# ---- write ----
os.makedirs(OUT, exist_ok=True)
def write(path, rows, sep=","):
    if not rows: return
    with open(path, "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0].keys()), delimiter=sep); w.writeheader(); w.writerows(rows)
for ccy in RATE:
    d = os.path.join(OUT, ccy); os.makedirs(d, exist_ok=True)
    write(os.path.join(d, "orders.csv"), orders[ccy]); write(os.path.join(d, "provider-export.csv"), provider[ccy])
    write(os.path.join(d, "settlement-payments.csv"), settle[ccy]); write(os.path.join(d, "settlement-report.csv"), report[ccy]); write(os.path.join(d, "bank-statement.csv"), bank[ccy], ";")
with open(os.path.join(OUT, "chain-recording.json"), "w") as f:
    json.dump({"label": "Test mode · illustrative data", "transfers": chain}, f)
write(os.path.join(OUT, "answer-key.csv"), key)
from collections import Counter
print(f"orders {sum(len(v) for v in orders.values())}, provider rows {sum(len(v) for v in provider.values())}, chain transfers {len(chain)}, "
      f"settlement lines {sum(len(v) for v in settle.values())}, batches {len(batches)}, bank lines {sum(len(v) for v in bank.values())}")
print("by currency:", {c: len(orders[c]) for c in RATE}); print("cases:", dict(sorted(Counter(k['case'] for k in key).items())))
print("networks:", dict(Counter(k['network'] for k in key if k['network'])))
