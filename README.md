# Beat the Market

A browser game built on real S&P 500 history (monthly, 1871–present).

Every month you get **$1**. Leave it in a savings account to wait for a better moment,
or invest it in the index. Your rival is the simplest investor there is: they put every
dollar in the market the month it arrives. Can you time the market well enough to finish ahead?

## How to play

- The index chart scrolls forward one month at a time (pause, step, or change speed anytime).
- **Invest all cash** (`B`) / **Invest ½** — move savings into the index at this month's price.
- **Sell ½** / **Sell all** (`S`) — move shares back into savings.
- **Auto-invest** (`A`) — invest each new dollar automatically.
- `Space` pauses, `N` / `→` advances one month (or use turn-based mode in the setup).
- The scoreboard shows your savings, invested value, total portfolio, and the
  always-invested market portfolio. The lower chart tracks you vs. the market vs. never investing.

Setup options: a **mystery period** (random start, dates and price level hidden until the end)
or a chosen start year; 10–40 year games; savings interest of 0/2/4% a year; and whether
dividends are reinvested (total return) or ignored (price only).

## Data

`data/sp500.json` is built from Robert Shiller's monthly S&P Composite dataset
(monthly average prices and annualized dividends), as mirrored by
[datasets/s-and-p-500](https://github.com/datasets/s-and-p-500). To refresh it:

```bash
curl -sSL -o /tmp/sp500.csv https://raw.githubusercontent.com/datasets/s-and-p-500/main/data/data.csv
python3 scripts/build_data.py /tmp/sp500.csv
```

## Running locally

It's a static site with no build step:

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000.

## Deploying to GitHub Pages

The workflow in `.github/workflows/pages.yml` deploys on every push to `main`.
In the repository's **Settings → Pages**, set **Source** to **GitHub Actions** once.
