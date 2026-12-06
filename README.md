# Beat the Market

A browser game built on real S&P 500 history (monthly, 1900–present).

Every month you get an income: **$1** in the first month, growing with inflation after that
(consumer prices from Shiller's CPI series, so the income is constant in real terms). Keep it in cash, invest it in the index, or borrow to invest more.
Can you beat the simplest strategy there is, investing all your cash every month and never
borrowing? Your score is how you rank against 1,000 random players.

## How to play

The page opens straight into a game at a random month of S&P 500 history (dates hidden, index
scaled to start at 100). The rules are listed on the page. The game is **turn based**: each month
your income lands in your cash account (shown under Cash); type how much to invest this month and press **Next month** (or
Enter) to do it and move on. The box starts each month at $1.

- A **positive amount** buys stock, from cash first and then by borrowing, up to **1.5x
  leverage** (stock worth 1.5 × your portfolio value, so debt is at most 50% of it).
- A **negative amount** sells stock, up to all of it. **0** holds.
- The allowed range is shown under the box, and amounts outside it are capped. Each choice is
  saved as a decision x in [−1, 1] (the share of buying power used, or of stock sold).

Cash earns a typical high-yield savings rate and debt costs a typical retail margin rate (see Data),
and the monthly income pays it down. All rates are nominal annual rates (APR): each month's interest
is the annual rate / 12, at the rate in effect over that month. If a market drop pushes you over 1.5x, stock is sold automatically
(a margin call); if your portfolio value reaches zero you're bankrupt. Dividends are reinvested.
The game has no fixed length: it runs until the data runs out (or you go bankrupt).

The page shows:

- current interest rates on savings and debt (per year), cash (negative when you owe), equities,
  and total portfolio value
- the market index over time, with your trades and margin calls
- the portfolio value of the "invest all cash, never take debt" strategy
- a histogram of **1,000 random players** on the same months, who each month invest a random
  amount between selling everything and the 1.5x maximum, with your value, the invest-all-cash
  value and the always-150%-leveraged value marked. Your final percentile among them is your grade (A+ 95+, A 85+, B 70+, C 50+,
  D 30+, F below 30).

All times are in months.

## Strategy Lab

The **Strategy Lab** tab shows two numbers for each strategy, over 30 years (360 months) from every
possible start month since 1900, under the game's rules: the time-weighted annualized return,
averaged over all starts, and the share of random players it beats. The random players are the game's
(each month a random decision between selling everything and the 1.5x maximum), 100 per start month
with a fixed seed, simulated in a background worker (`lab-random-worker.js`); a strategy beats one when
its final portfolio value is higher (ties count half), and the share is averaged over starts. The
built-in strategies are:

- **Invest each dollar as it comes in** (the baseline)
- **Always stay 150% leveraged**: rebalance to 1.5x every month
- **Lever up after drops, trim at records**: start at 100%; after a month down more than 5% go to
  150% leverage; at an all-time record cut leverage by 5 points (not below 0%); otherwise keep it

Below the built-ins, **write your own strategy in Python**. Define
`target(prices, borrow_rate, savings_rate, cash, equities)`; it runs every month after the income arrives,
is called with these named inputs, and returns the leverage to rebalance to (0 = all cash, 1 = fully
invested, 1.5 = the maximum; `None` keeps last month's target):

- `prices`: the index level for the last 120 months, oldest first (`prices[-1]` is this month; fewer
  than 120 before 1910)
- `borrow_rate`, `savings_rate`: the current margin and savings rates, per year, as fractions (a
  month's interest is the rate / 12)
- `cash`: cash after this month's income (negative when you owe); `equities`: the value of the stock

Optional globals `NAME` and `START` set the table label and the first month's leverage. The editor has
examples (the invest-each-dollar and always-150% built-ins rewritten in Python reproduce their numbers
exactly), keeps your code in localStorage, and shows `print()` output and Python errors with the month
they happened in. Your strategy is added to the table with the same two numbers.

Python runs in the browser with [Pyodide](https://pyodide.org) (loaded from the jsDelivr CDN when the
tab opens) in a module Web Worker (`lab-worker.js`), calling the same rules engine (`Sim.runTarget`)
as the built-ins; about 420,000 monthly calls take one to a few seconds.

The time-weighted return chains each month's growth (value before the new income over last month's
value), so it measures the strategy rather than the deposits. Bankruptcy counts as -100%.

Code: `sim.js` (rules engine: random players and replays; also runs in Node), `ui.js` (helpers and
the histogram), `history.js` (saving sessions), `app.js` (the game), `lab.js` (Strategy Lab), `lab-py.js` (Python harness and examples),
`lab-worker.js` (runs Python off the main thread).

## Play history

Every game is saved to the iNaturalistReactNative project's Firebase Realtime Database under
`stockPickerGame/sessions/<sessionId>` (REST API, no SDK; the database accepts unauthenticated
writes and requires auth for reads). A session is first saved when the player makes their first
decision (just loading the page saves nothing), then every 12 months, when the tab is hidden, and when
it ends. Abandoned sessions keep `status: "playing"`. Each record holds:

- `settings`: start index and month, months of data available, random-player seed, income
  (`incomeGrowth: "cpi"` from schema v4; older sessions had a flat $1 and replay that way), rate
  conversion (`monthlyRate: "apr"`, annual / 12, from v5; older sessions used (1 + annual)^(1/12)
  and replay that way),
  leverage cap, rates model, data range
- `decisions`: the decision x in [−1, 1] for each month; `trades` and `marginCalls`
- `trace`: per-month price, cash, stock, net worth, market and savings-only values
- `progress`: a snapshot updated on every save (months played, net worth, invest-all-cash and
  always-150% values, percentiles, grade), so unfinished games can be read too
- `result`: months played, final values, percentile and grade, and `replayMatches`
- `playerId`: a random anonymous id kept in the browser's localStorage, so every session from the
  same browser shares it; `playerSessionNumber` is the nth game from that browser
- `client`: a coarse description: `label` (e.g. "Safari on iOS"), OS, browser, language, time zone,
  screen size, touch, user agent and page URL

Every Strategy Lab program that runs without errors is saved to
`stockPickerGame/strategies/<runId>`: `code`, `name`, `start` (START), `settings` (months per run,
number of starts, leverage cap, data range, Pyodide version), `result` (mean, worst and best
annualized return, share of random players beaten, bankruptcies, run time), `playerId`,
`client` and `createdAt`. Failed or stopped runs aren't saved.

Each player also has an index at `stockPickerGame/players/<playerId>`: `client`, `lastSeen` and
`sessions: { <sessionId>: startedAt }` and `strategies: { <runId>: createdAt }`.

`FIREBASE_DB_SECRET=... python3 scripts/list_sessions.py` lists every session grouped by player
(`--json out.json` also saves them all). `FIREBASE_DB_SECRET=... node scripts/sessions_table.js` prints
a table of every session (start time, player and client, months played) with the player's value
against investing every $1 and against always 150% leveraged on the same months, replayed with the
current data (`--csv out.csv` also writes a CSV; `--file sessions.json` uses an export instead).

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
- **Inflation** (what grows the monthly income): the consumer price index from the same Shiller
  file (CPI-U). Month k's income is `cpi[start + k] / cpi[start]` dollars.
- **Savings rate** (what cash earns): a typical high-yield savings account, modeled as the
  risk-free rate minus 0.5 points, but never below 0.5% a year (what online banks paid when
  T-bills were near zero). For example about 4.7% in 2024, 0.5% in 2021, 14.5% in 1981.
- **Margin rate** (what debt costs): a low-cost retail margin account, modeled as the historical
  **broker call rate** plus 0.5 points. The broker call rate is what brokers pay banks to fund their
  customers' margin loans and what retail margin rates are quoted off. No historical series of retail
  margin rates exists, so the markup is an assumption: Interactive Brokers charges small balances fed
  funds + 1.5 (about call + 0.2), and Ayres & Nalebuff's "Diversification Across Time" uses call + 0.3.
  - Through Nov 1970: the New York call money rate (NBER, `M13001USM156NNBR`)
  - Dec 1970–present: the effective federal funds rate (FRED `FEDFUNDS`) plus 1.29 points, the median
    gap between the two series over their 1954–70 overlap
  - For example about 7.1% in 2024, 1.9% in 2021, 21% in 1981, and 1.5% in 1933–46, when call money
    was posted at 1%. Call money spiked in panics (45% a year for a month in 1907); those are kept.
  LIBOR isn't used: it only covers 1986–2023.

The data set starts in January 1900 (`FIRST_MONTH`). The spreads and floors are constants at the top of the script. Its docstring lists the download URLs. Run it as
`python3 scripts/build_data.py sp500.csv TB3MS.csv TNOTE.csv CP.csv FEDFUNDS.csv CALL.csv`.

## Running locally

It's a static site with no build step:

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000.

## Deploying to GitHub Pages

The workflow in `.github/workflows/pages.yml` deploys on every push to `main`.
In the repository's **Settings → Pages**, set **Source** to **GitHub Actions** once.
