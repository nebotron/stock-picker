# Beat the Market

A browser game built on real S&P 500 history (monthly, 1900–present).

Every month you get **$1**. Keep it in cash, invest it in the index, or borrow to invest more.
Can you beat the simplest strategy there is, investing all your cash every month and never
borrowing? Your score is how you rank against 1,000 random players.

## How to play

The page opens straight into a game at a random month of S&P 500 history (dates hidden, index
scaled to start at 100). The rules are listed on the page. The game is **turn based**: each month
$1 lands in your cash account; type how much to invest this month and press **Next month** (or
Enter) to do it and move on. The box starts each month at $1.

- A **positive amount** buys stock, from cash first and then by borrowing, up to **1.5x
  leverage** (stock worth 1.5 × your portfolio value, so debt is at most 50% of it).
- A **negative amount** sells stock, up to all of it. **0** holds.
- The allowed range is shown under the box, and amounts outside it are capped. Each choice is
  saved as a decision x in [−1, 1] (the share of buying power used, or of stock sold).

Cash earns a typical high-yield savings rate and debt costs a typical retail margin rate (see Data),
and the monthly $1 pays it down. If a market drop pushes you over 1.5x, stock is sold automatically
(a margin call); if your portfolio value reaches zero you're bankrupt. Dividends are reinvested.
The game has no fixed length: it runs until the data runs out (or you go bankrupt).

The page shows:

- current interest rates on savings and debt (per month), cash (negative when you owe), equities,
  and total portfolio value
- the market index over time, with your trades and margin calls
- the portfolio value of the "invest all cash, never take debt" strategy
- a histogram of **1,000 random players** on the same months, who each month invest a random
  amount between selling everything and the 1.5x maximum, with your value and the invest-all-cash
  value marked. Your final percentile among them is your grade (A+ 95+, A 85+, B 70+, C 50+,
  D 30+, F below 30).

All times are in months.

## Strategy Lab

The **Strategy Lab** tab shows one number for each of three strategies: the time-weighted annualized
return over 30 years (360 months), averaged over every possible start month since 1900, under the game's rules:

- **Invest each dollar as it comes in** (the baseline)
- **Always stay 150% leveraged**: rebalance to 1.5x every month
- **Lever up after drops, trim at records**: start at 100%; after a month down more than 5% go to
  150% leverage; at an all-time record cut leverage by 5 points (not below 0%); otherwise keep it

The time-weighted return chains each month's growth (value before the new $1 over last month's
value), so it measures the strategy rather than the deposits. Bankruptcy counts as -100%.

Code: `sim.js` (rules engine: random players and replays; also runs in Node), `ui.js` (helpers and
the histogram), `history.js` (saving sessions), `app.js` (the game), `lab.js` (Strategy Lab).

## Play history

Every game is saved to the iNaturalistReactNative project's Firebase Realtime Database under
`stockPickerGame/sessions/<sessionId>` (REST API, no SDK; the database accepts unauthenticated
writes and requires auth for reads). A session is saved when it starts, every 12 months, when the
tab is hidden, and when it ends. Abandoned sessions keep `status: "playing"`. Each record holds:

- `settings`: start index and month, months of data available, random-player seed, income,
  leverage cap, loan spread, data range
- `decisions`: the decision x in [−1, 1] for each month; `trades` and `marginCalls`
- `trace`: per-month price, cash, stock, net worth, market and savings-only values
- `result`: months played, final values, percentile and grade, and `replayMatches`
- `playerId`: a random anonymous id kept in the browser's localStorage

`node scripts/replay_session.js session.json` rebuilds a session from its settings and decisions
(`Sim.playGame` in `sim.js`) and checks it against the saved trace.

## Data

`data/sp500.json` is built by `scripts/build_data.py` from:

- **S&P 500 prices and dividends:** Robert Shiller's monthly S&P Composite (monthly average prices,
  annualized dividends), as mirrored by [datasets/s-and-p-500](https://github.com/datasets/s-and-p-500).
- **Risk-free rate**, from FRED:
  - 1934–present: 3-month Treasury bill rate (`TB3MS`)
  - 1920–1933: 3–6 month Treasury notes and certificates (NBER, `M1329AUSM193NNBR`)
  - 1900–1919: no T-bills existed, so the New York commercial paper rate (NBER, `M13002US35620M156NNBR`)
    minus its median premium over Treasury notes in 1920–33 (about 1.2 points)
- **Savings rate** (what cash earns): a typical high-yield savings account, modeled as the
  risk-free rate minus 0.5 points, but never below 0.5% a year (what online banks paid when
  T-bills were near zero). For example about 4.7% in 2024, 0.5% in 2021, 14.5% in 1981.
- **Margin rate** (what debt costs): a typical retail margin account on a small balance, modeled as
  the bank prime rate (`MPRIME`, 1949–present) plus 4 points, but never below 8% a year (big retail
  brokers charged small balances about 8–9% even when prime was 3.25%). Before 1949 it uses the New York
  call-money rate (NBER, `M13001USM156NNBR`) that broker loans were priced from; it matches prime
  closely over 1949–70. For example about 12.5% in 2024, 8% in 2021, 24% in 1981.

The data set starts in January 1900 (`FIRST_MONTH`). The spreads and floors are constants at the top of the script. Its docstring lists the download URLs. Run it as
`python3 scripts/build_data.py sp500.csv TB3MS.csv TNOTE.csv CP.csv PRIME.csv CALL.csv`.

## Running locally

It's a static site with no build step:

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000.

## Deploying to GitHub Pages

The workflow in `.github/workflows/pages.yml` deploys on every push to `main`.
In the repository's **Settings → Pages**, set **Source** to **GitHub Actions** once.
