"""Build data/sp500.json: monthly S&P 500 prices, dividends, a risk-free rate, and the consumer
savings and margin rates the game uses.

Inputs (download to any folder, then pass the paths):
  sp500.csv  Robert Shiller's monthly S&P composite (via datahub.io "s-and-p-500"); also the
             source of the consumer price index (cpi), used to grow the monthly income
             https://raw.githubusercontent.com/datasets/s-and-p-500/main/data/data.csv
  TB3MS.csv  3-month Treasury bill rate, 1934-present (FRED)
             https://fred.stlouisfed.org/graph/fredgraph.csv?id=TB3MS
  TNOTE.csv  3-6 month Treasury notes & certificates yield, 1920-1934 (NBER macrohistory, FRED)
             https://fred.stlouisfed.org/graph/fredgraph.csv?id=M1329AUSM193NNBR
  CP.csv     New York City commercial paper rate, 1857-1971 (NBER macrohistory, FRED)
             https://fred.stlouisfed.org/graph/fredgraph.csv?id=M13002US35620M156NNBR
  FEDFUNDS.csv  Effective federal funds rate, 1954-present (FRED)
             https://fred.stlouisfed.org/graph/fredgraph.csv?id=FEDFUNDS
  CALL.csv   Call money rate, mixed collateral, 1857-1970 (NBER macrohistory, FRED)
             https://fred.stlouisfed.org/graph/fredgraph.csv?id=M13001USM156NNBR

Rates (nominal annual %, one value per month; the game charges/credits annual / 12 each month):
  rate    risk-free: T-bills from 1934, short Treasury notes for 1920-1933, and before 1920 (no
          T-bills existed) the commercial paper rate minus its median spread over Treasury notes
          in 1920-1933.
  save    a typical consumer high-yield savings account: risk-free - SAVINGS_SPREAD, but never
          below SAVINGS_FLOOR (online banks paid ~0.5% when T-bills were near zero).
  call    the broker call rate (what brokers pay banks to fund customers' margin loans, and what
          retail margin rates are quoted off): the NYC call money rate through Nov 1970, then the
          effective fed funds rate plus the median gap between the two series over their 1954-1970
          overlap (about 1.3 points). No historical series of retail margin rates exists.
  margin  a low-cost retail margin loan: broker call rate + MARGIN_SPREAD (Interactive Brokers
          charges small balances fed funds + 1.5, about call + 0.2; Ayres & Nalebuff use call + 0.3).

Usage: python3 scripts/build_data.py sp500.csv TB3MS.csv TNOTE.csv CP.csv FEDFUNDS.csv CALL.csv
"""
import csv, json, statistics, sys

SAVINGS_SPREAD = 0.5   # high-yield savings pays about T-bills - 0.5 points...
SAVINGS_FLOOR = 0.5    # ...but not less than 0.5%
MARGIN_SPREAD = 0.5    # a low-cost broker's markup over the broker call rate
FIRST_MONTH = "1900-01" # the data set starts here

sp_path, tb_path, tn_path, cp_path, ff_path, call_path = sys.argv[1:7]

def fred(path):
    rows = list(csv.reader(open(path)))[1:]
    return {r[0][:7]: float(r[1]) for r in rows if r[1] not in (".", "")}

tbill, tnote, cpaper = fred(tb_path), fred(tn_path), fred(cp_path)
fedfunds, call = fred(ff_path), fred(call_path)

CALL_FF_GAP = statistics.median(call[k] - fedfunds[k] for k in fedfunds if k in call)

def broker_call(month):
    """NYC call money through Nov 1970, then fed funds + CALL_FF_GAP (carrying values over gaps)."""
    if month in call:
        broker_call.last = call[month]
    elif month in fedfunds and month > max(call):
        broker_call.last = fedfunds[month] + CALL_FF_GAP
    return broker_call.last
broker_call.last = None
spread = statistics.median(cpaper[k] - tnote[k] for k in tnote if k in cpaper and k < "1934-01")

def cash_rate(month):
    if month >= "1934-01" and month in tbill:
        return tbill[month]
    if month >= "1920-01" and month in tnote:
        return tnote[month]
    if month in cpaper:
        return max(0.0, cpaper[month] - spread)
    raise KeyError(month)

dates, prices, divs, rates, saves, calls, margins, cpis = [], [], [], [], [], [], [], []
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
    cpis.append(round(float(r["Consumer Price Index"]), 3))  # CPI-U (Shiller), for inflation
    rf = cash_rate(m)
    rates.append(round(rf, 2))  # annual % risk-free rate
    saves.append(round(max(SAVINGS_FLOOR, rf - SAVINGS_SPREAD), 2))
    bc = broker_call(m)
    calls.append(round(bc, 2))
    margins.append(round(bc + MARGIN_SPREAD, 2))

json.dump({
    "source": "S&P: Robert Shiller (via datahub.io/core/s-and-p-500). Risk-free rate: FRED TB3MS (1934+), "
              "NBER short Treasury notes (1920-33), NBER NYC commercial paper minus %.2f pt (1871-1919). "
              "Savings: risk-free - %.1f pt, floor %.1f%%. Broker call rate: NBER NYC call money "
              "(to Nov 1970), then FRED FEDFUNDS + %.2f pt. Margin: broker call + %.1f pt. CPI: Shiller (CPI-U)." % (spread, SAVINGS_SPREAD, SAVINGS_FLOOR, CALL_FF_GAP, MARGIN_SPREAD),
    "ratesModel": "save=max(%.1f, riskfree-%.1f); margin=broker_call+%.1f" % (SAVINGS_FLOOR, SAVINGS_SPREAD, MARGIN_SPREAD),
    "start": dates[0], "end": dates[-1],
    "price": prices, "dividend": divs, "rate": rates, "save": saves, "call": calls, "margin": margins,
    "cpi": cpis,
}, open("data/sp500.json", "w"), separators=(",", ":"))
print(dates[0], dates[-1], len(dates), "cp spread", round(spread, 2))
