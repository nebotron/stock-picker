"""Build data/sp500.json from Robert Shiller's monthly S&P composite dataset.

Source CSV (mirrored by the datahub.io "s-and-p-500" dataset):
https://raw.githubusercontent.com/datasets/s-and-p-500/main/data/data.csv

Usage: python3 scripts/build_data.py path/to/data.csv
"""
import csv, json, sys

rows = list(csv.DictReader(open(sys.argv[1])))
dates, prices, divs = [], [], []
last_div = None
for r in rows:
    if not r["SP500"]:
        continue
    p = float(r["SP500"])
    d = float(r["Dividend"]) if r["Dividend"] else last_div  # carry forward latest known
    last_div = d
    dates.append(r["Date"][:7])
    prices.append(round(p, 4))
    divs.append(round(d, 4))  # annualized dividend per share

json.dump({
    "source": "Robert Shiller, U.S. Stock Markets 1871-present (via datahub.io/core/s-and-p-500)",
    "start": dates[0], "end": dates[-1],
    "price": prices, "dividend": divs,
}, open("data/sp500.json", "w"), separators=(",", ":"))
print(dates[0], dates[-1], len(dates))
