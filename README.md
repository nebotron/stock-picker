# Beat the Market

A browser game built on real S&P 500 history (monthly, 1871–present).

Every month you get **$1**. Leave it in a savings account to wait for a better moment,
or invest it in the index. Your rival is the simplest investor there is: they put every
dollar in the market the month it arrives. Can you time the market well enough to finish ahead?

## How to play

The game is **turn based** and always starts at a random month, with dates hidden until the end.
All times and rates are shown in months (games last 120–480 months).
Each month $1 lands in your cash account and you make one decision, a number from **−1 to +1**:

- **+1** buys as much stock as allowed: all your cash, plus borrowing up to **1.5x leverage**
  (stock worth 1.5 × your net worth, so debt is at most 50% of net worth). +0.5 uses half of that.
- **−1** sells all your stock; −0.5 sells half. **0** holds.
- Keys: `B` = +1, `H` = 0, `S` = −1, or set the slider (`←`/`→`) and press `Enter`.

Cash earns the historical risk-free rate (T-bills). A loan costs that rate plus about 0.17% a month, and the
monthly $1 pays it down. If a market drop pushes you over 1.5x, stock is sold automatically (a margin
call); if your net worth reaches zero you're bankrupt. Dividends are always reinvested.

The scoreboard shows cash or loan, stock and leverage, your net worth, and the market player, who
invests every $1 the month it arrives. The lower chart tracks you vs. the market vs. never investing.

## Your rating

When a game ends, the page simulates 2,000 **random players** over the same period with the same
rules. Each picks its own chance *p* (0–100%) and, every month, invests all its savings with
probability *p*. A histogram shows where they finished relative to buying every month, with markers
for you, the market and a buy-the-dip rule. Your percentile among them becomes a letter grade
(A+ 95+, A 85+, B 70+, C 50+, D 30+, F below 30).

## Strategy Lab

The **Strategy Lab** tab tests a rule across every historical start date for a chosen game length:

- Buy every month
- Buy the dip: invest when the index is below X% of its record high
- Below moving average: invest when the index is under its N-month average
- Save up, then invest: invest once savings reach $K
- Random: invest with a fixed chance each month
- Leveraged, every month: invest everything and borrow up to a target leverage (1.0–1.5x)
- Never invest

For each start date it ranks the rule against 250 random players, computed in a Web Worker. It then
shows a grade, how often the rule beats buying every month, a chart of its result by start date
against the middle 90% of random players, a histogram of its percentile ranks, and a comparison
table. Click any start date on the chart to play that period yourself.

Code layout: `sim.js` (simulation engine shared by the game, the lab and `worker.js`), `ui.js`
(helpers and canvas charts), `app.js` (game), `lab.js` (Strategy Lab).

## Play history

Every game is saved to the iNaturalistReactNative project's Firebase Realtime Database under
`stockPickerGame/sessions/<sessionId>` (REST API, no SDK; the database accepts unauthenticated
writes and requires auth for reads). A session is saved when it starts, every 12 months, when the
tab is hidden, and when it ends. Each record holds:

- `settings`: start index and month, length, income, leverage cap, loan spread, data range
- `decisions`: the decision x in [−1, 1] for each month; `trades` and `marginCalls`
- `trace`: per-month price, cash, stock, net worth, market and savings-only values
- `result`: final values, percentile and grade, and `replayMatches`
- `playerId`: a random anonymous id kept in the browser's localStorage

`node scripts/replay_session.js session.json` rebuilds a session from its settings and decisions
(`Sim.playGame` in `sim.js`) and checks it against the saved trace.

## Data

`data/sp500.json` is built by `scripts/build_data.py` from:

- **S&P 500 prices and dividends:** Robert Shiller's monthly S&P Composite (monthly average prices,
  annualized dividends), as mirrored by [datasets/s-and-p-500](https://github.com/datasets/s-and-p-500).
- **Risk-free cash rate** (what your savings earn by default), from FRED:
  - 1934–present: 3-month Treasury bill rate (`TB3MS`)
  - 1920–1933: 3–6 month Treasury notes and certificates (NBER, `M1329AUSM193NNBR`)
  - 1871–1919: no T-bills existed, so the New York commercial paper rate (NBER, `M13002US35620M156NNBR`)
    minus its median premium over Treasury notes in 1920–33 (about 1.2 points)

The script's docstring lists the download URLs. Run it as
`python3 scripts/build_data.py sp500.csv TB3MS.csv TNOTE.csv CP.csv`.

## Running locally

It's a static site with no build step:

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000.

## Deploying to GitHub Pages

The workflow in `.github/workflows/pages.yml` deploys on every push to `main`.
In the repository's **Settings → Pages**, set **Source** to **GitHub Actions** once.
