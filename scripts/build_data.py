"""Build data/sp500.json: monthly S&P 500 prices, dividends, a risk-free rate, and the consumer
savings and margin rates the game uses.

Inputs (download to any folder, then pass the paths):
  sp500.csv  Robert Shiller's monthly S&P composite (via datahub.io "s-and-p-500")
             https://raw.githubusercontent.com/datasets/s-and-p-500/main/data/data.csv
  TB3MS.csv  3-month Treasury bill rate, 1934-present (FRED)
             https://fred.stlouisfed.org/graph/fredgraph.csv?id=TB3MS
  TNOTE.csv  3-6 month Treasury notes & certificates yield, 1920-1934 (NBER macrohistory, FRED)
             https://fred.stlouisfed.org/graph/fredgraph.csv?id=M1329AUSM193NNBR
  CP.csv     New York City commercial paper rate, 1857-1971 (NBER macrohistory, FRED)
             https://fred.stlouisfed.org/graph/fredgraph.csv?id=M13002US35620M156NNBR
  PRIME.csv  Bank prime loan rate, 1949-present (FRED)
             https://fred.stlouisfed.org/graph/fredgraph.csv?id=MPRIME
  CALL.csv   Call money rate, mixed collateral, 1857-1970 (NBER macrohistory, FRED)
             https://fred.stlouisfed.org/graph/fredgraph.csv?id=M13001USM156NNBR

Rates (annual %, one value per month):
  rate    risk-free: T-bills from 1934, short Treasury notes for 1920-1933, and before 1920 (no
          T-bills existed) the commercial paper rate minus its median spread over Treasury notes
          in 1920-1933.
  save    a typical consumer high-yield savings account: risk-free - SAVINGS_SPREAD, but never
          below SAVINGS_FLOOR (online banks paid ~0.5% when T-bills were near zero).
  margin  a typical retail margin loan: the bank prime rate (1949+) or, before that, the NYC call
          money rate that broker loans were priced from (the two match closely in 1949-1970),
          plus MARGIN_SPREAD, but never below MARGIN_FLOOR.

Usage: python3 scripts/build_data.py sp500.csv TB3MS.csv TNOTE.csv CP.csv PRIME.csv CALL.csv
"""
import csv, json, statistics, sys

SAVINGS_SPREAD = 0.5   # high-yield savings pays about T-bills - 0.5 points...
SAVINGS_FLOOR = 0.5    # ...but not less than 0.5%
MARGIN_SPREAD = 4.0    # small retail margin balances cost about prime + 4 points...
FIRST_MONTH = "1900-01" # the data set starts here
MARGIN_FLOOR = 8.0     # ...and brokers kept them near 8% even when prime was 3.25% (2009-15, 2020-21)

sp_path, tb_path, tn_path, cp_path, prime_path, call_path = sys.argv[1:7]

def fred(path):
    rows = list(csv.reader(open(path)))[1:]
    return {r[0][:7]: float(r[1]) for r in rows if r[1] not in (".", "")}

tbill, tnote, cpaper = fred(tb_path), fred(tn_path), fred(cp_path)
prime, call = fred(prime_path), fred(call_path)

def base_lending(month):
    """Prime rate from 1949, NYC call money rate before (carrying the last value over gaps)."""
    if month >= "1949-01" and month in prime:
        return prime[month]
    if month in call:
        base_lending.last = call[month]
    return base_lending.last
base_lending.last = None
spread = statistics.median(cpaper[k] - tnote[k] for k in tnote if k in cpaper and k < "1934-01")

def cash_rate(month):
    if month >= "1934-01" and month in tbill:
        return tbill[month]
    if month >= "1920-01" and month in tnote:
        return tnote[month]
    if month in cpaper:
        return max(0.0, cpaper[month] - spread)
    raise KeyError(month)

dates, prices, divs, rates, saves, margins = [], [], [], [], [], []
last_div = None
for r in csv.DictReader(open(sp_path)):
    if not r["SP500"]:
        continue
    d = float(r["Dividend"]) if r["Dividend"] else last_div  # carry forward latest known
    last_div = d
    m = r["Date"][:7]
    if m < FIRST_MONTH:
        continue
    dates.append(m)
    prices.append(round(float(r["SP500"]), 4))
    divs.append(round(d, 4))            # annualized dividend per share
    rf = cash_rate(m)
    rates.append(round(rf, 2))  # annual % risk-free rate
    saves.append(round(max(SAVINGS_FLOOR, rf - SAVINGS_SPREAD), 2))
    margins.append(round(max(MARGIN_FLOOR, base_lending(m) + MARGIN_SPREAD), 2))

json.dump({
    "source": "S&P: Robert Shiller (via datahub.io/core/s-and-p-500). Risk-free rate: FRED TB3MS (1934+), "
              "NBER short Treasury notes (1920-33), NBER NYC commercial paper minus %.2f pt (1871-1919). "
              "Savings: risk-free - %.1f pt, floor %.1f%%. Margin: FRED MPRIME (1949+) / NBER call money "
              "(before) + %.1f pt, floor %.1f%%." % (spread, SAVINGS_SPREAD, SAVINGS_FLOOR, MARGIN_SPREAD, MARGIN_FLOOR),
    "ratesModel": "save=max(%.1f, riskfree-%.1f); margin=max(%.1f, prime_or_call+%.1f)" % (SAVINGS_FLOOR, SAVINGS_SPREAD, MARGIN_FLOOR, MARGIN_SPREAD),
    "start": dates[0], "end": dates[-1],
    "price": prices, "dividend": divs, "rate": rates, "save": saves, "margin": margins,
}, open("data/sp500.json", "w"), separators=(",", ":"))
print(dates[0], dates[-1], len(dates), "cp spread", round(spread, 2))
