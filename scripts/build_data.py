"""Build data/sp500.json: monthly S&P 500 prices, dividends and a risk-free cash rate.

Inputs (download to any folder, then pass the paths):
  sp500.csv  Robert Shiller's monthly S&P composite (via datahub.io "s-and-p-500")
             https://raw.githubusercontent.com/datasets/s-and-p-500/main/data/data.csv
  TB3MS.csv  3-month Treasury bill rate, 1934-present (FRED)
             https://fred.stlouisfed.org/graph/fredgraph.csv?id=TB3MS
  TNOTE.csv  3-6 month Treasury notes & certificates yield, 1920-1934 (NBER macrohistory, FRED)
             https://fred.stlouisfed.org/graph/fredgraph.csv?id=M1329AUSM193NNBR
  CP.csv     New York City commercial paper rate, 1857-1971 (NBER macrohistory, FRED)
             https://fred.stlouisfed.org/graph/fredgraph.csv?id=M13002US35620M156NNBR

The cash rate is the best available proxy for a risk-free savings account:
T-bills from 1934, short Treasury notes for 1920-1933, and before 1920 (no T-bills
existed) the commercial paper rate minus its median spread over Treasury notes in 1920-1933.

Usage: python3 scripts/build_data.py sp500.csv TB3MS.csv TNOTE.csv CP.csv
"""
import csv, json, statistics, sys

sp_path, tb_path, tn_path, cp_path = sys.argv[1:5]

def fred(path):
    rows = list(csv.reader(open(path)))[1:]
    return {r[0][:7]: float(r[1]) for r in rows if r[1] not in (".", "")}

tbill, tnote, cpaper = fred(tb_path), fred(tn_path), fred(cp_path)
spread = statistics.median(cpaper[k] - tnote[k] for k in tnote if k in cpaper and k < "1934-01")

def cash_rate(month):
    if month >= "1934-01" and month in tbill:
        return tbill[month]
    if month >= "1920-01" and month in tnote:
        return tnote[month]
    if month in cpaper:
        return max(0.0, cpaper[month] - spread)
    raise KeyError(month)

dates, prices, divs, rates = [], [], [], []
last_div = None
for r in csv.DictReader(open(sp_path)):
    if not r["SP500"]:
        continue
    d = float(r["Dividend"]) if r["Dividend"] else last_div  # carry forward latest known
    last_div = d
    m = r["Date"][:7]
    dates.append(m)
    prices.append(round(float(r["SP500"]), 4))
    divs.append(round(d, 4))            # annualized dividend per share
    rates.append(round(cash_rate(m), 2))  # annual % rate on risk-free cash

json.dump({
    "source": "S&P: Robert Shiller (via datahub.io/core/s-and-p-500). Cash rate: FRED TB3MS (1934+), "
              "NBER short Treasury notes (1920-33), NBER NYC commercial paper minus %.2f pt (1871-1919)." % spread,
    "start": dates[0], "end": dates[-1],
    "price": prices, "dividend": divs, "rate": rates,
}, open("data/sp500.json", "w"), separators=(",", ":"))
print(dates[0], dates[-1], len(dates), "cp spread", round(spread, 2))
