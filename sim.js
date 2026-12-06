"use strict";
/*
 * Simulation engine shared by the game (random players, replay checks) and
 * scripts/replay_session.js. No DOM access, so it also runs in Node.
 *
 * Rules match the game: in month k of a run starting at index s (i = s + k),
 *   1. if k > 0: shares grow by that month's dividend (always reinvested); positive cash earns
 *      last month's consumer savings rate, a loan (negative cash) costs last month's margin rate.
 *      The data's rates are nominal annual rates (APR, %), so a month's rate is annual / 12.
 *   2. the monthly income arrives in cash (paying down any loan): $1 in the first month, then
 *      growing with inflation, $1 x cpi[i] / cpi[s]
 *   3. the strategy decides: invest all cash (true), hold (false), or rebalance stock to a
 *      target leverage L x net worth (a number, borrowing if needed, at most MAX_LEVERAGE)
 * Final value = net worth = cash + shares * price at the last month (0 if bankrupt).
 */
(function (root) {
  const MAX_LEVERAGE = 1.5;    // stock may be at most 1.5x net worth (debt up to 50% of net worth)

  // Small fast seeded PRNG (mulberry32) so results are reproducible.
  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /**
   * Precompute per-month factors. Settings default to the game's: historical rates, dividends,
   * income growing with inflation (inflation: false gives a flat $1, as games saved before it).
   * rates: "apr" (default) treats the annual rates as nominal, compounded monthly: a month's
   * factor is 1 + annual / 12. "apy" is the old conversion, (1 + annual)^(1/12), used to replay
   * games saved before the fix.
   */
  function prepare(data, settings = {}) {
    settings = { div: true, inflation: true, rates: "apr", ...settings };
    const monthly = settings.rates === "apy"
      ? (pct) => Math.pow(1 + pct / 100, 1 / 12)
      : (pct) => 1 + pct / 100 / 12;
    const n = data.price.length;
    const P = Float64Array.from(data.price);
    const divf = new Float64Array(n);
    const cashf = new Float64Array(n);
    const loanf = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      divf[i] = settings.div ? 1 + data.dividend[i] / 12 / P[i] : 1;
      // Consumer rates from data/sp500.json (nominal annual %): high-yield savings and retail margin.
      cashf[i] = monthly(data.save[i]);
      loanf[i] = monthly(data.margin[i]);
    }
    // Consumer price index: the monthly income is $1 x cpi[i] / cpi[start].
    const cpi = settings.inflation ? Float64Array.from(data.cpi) : new Float64Array(n).fill(1);
    const ath = new Float64Array(n);        // record high up to and including month i
    for (let i = 0, hi = 0; i < n; i++) { hi = Math.max(hi, P[i]); ath[i] = hi; }
    return { P, divf, cashf, loanf, ath, cpi, n, inflation: settings.inflation, rates: settings.rates };
  }




  /**
   * Replay a player's game exactly as the game plays it, from the start index, length and the
   * list of monthly decisions (x in [-1, 1], index = month, 0-based), using stepMonth.
   * Used to verify saved sessions.
   * Returns { final, bankrupt, marginCalls, interestPaid, trace: [{ m, price, cash, stock, value }] }.
   */
  function playGame(ctx, s, n, decisions) {
    const st = newState();
    const marginCalls = [], trace = [];
    for (let k = 0; k < n; k++) {
      const i = s + k;
      const shBefore = st.sh * (k ? ctx.divf[i] : 1);
      const x = Math.max(-1, Math.min(1, +decisions[k] || 0));
      const forced = stepMonth(ctx, st, i, k, x, k === n - 1);
      if (forced === Infinity) marginCalls.push({ m: k, amt: shBefore * ctx.P[i] });
      else if (forced) marginCalls.push({ m: k, amt: forced });
      trace.push({ m: k, price: ctx.P[i], cash: st.cash, stock: st.sh * ctx.P[i], value: valueOf(ctx, st, i) });
      if (st.bankrupt) break;
    }
    return { final: trace[trace.length - 1].value, bankrupt: st.bankrupt, marginCalls, interestPaid: st.interestPaid, trace };
  }



  /** Fresh player state: cash (negative = loan) and shares. */
  const newState = () => ({ cash: 0, sh: 0, interestPaid: 0, bankrupt: false, cpi0: 0, income: 0 });

  /** The monthly income in month i of a run that started at month s: $1 grown with inflation. */
  const incomeAt = (ctx, s, i) => ctx.cpi[i] / ctx.cpi[s];

  /**
   * One month of the game for one player (i = s + k), shared by the game replay, the random
   * players and the Strategy Lab so they all follow identical rules:
   *   1. k > 0: dividends reinvested; cash earns / loan costs last month's rate
   *   2. k > 0: margin check: net worth <= 0 -> bankrupt (stops); stock > 1.5x net worth ->
   *      sell down to 1.5x
   *   3. the income arrives: $1 in month 0, then $1 x cpi[i] / cpi[start] (st.income)
   *   4. decision x in [-1, 1] (skipped in the last month): x > 0 buys x * buying power, where
   *      buying power = max(0, 1.5 x net worth - stock); x < 0 sells -x of the stock.
   *      Trades under $0.005 are skipped.
   * Returns the forced-sale amount (0 if none, Infinity on bankruptcy).
   */
  function stepMonth(ctx, st, i, k, x, isLast) {
    if (st.bankrupt) return 0;
    const { P, divf, cashf, loanf } = ctx;
    let forced = 0;
    if (k) {
      st.sh *= divf[i];
      if (st.cash >= 0) st.cash *= cashf[i - 1];
      else { const before = st.cash; st.cash *= loanf[i - 1]; st.interestPaid += before - st.cash; }
      if (st.sh > 0) {
        const e = st.cash + st.sh * P[i];
        if (e <= 0) { st.cash = e; st.sh = 0; st.bankrupt = true; return Infinity; }
        const over = st.sh * P[i] - MAX_LEVERAGE * e;
        if (over > 1e-9) { st.sh -= over / P[i]; st.cash += over; forced = over; }
      }
    }
    if (!k) st.cpi0 = ctx.cpi[i];
    st.income = ctx.cpi[i] / st.cpi0;
    st.cash += st.income;
    if (!isLast && x) {
      if (x > 0) {
        const bp = Math.max(0, MAX_LEVERAGE * (st.cash + st.sh * P[i]) - st.sh * P[i]);
        const amt = Math.min(x, 1) * bp;
        if (amt >= 0.005) { st.cash -= amt; st.sh += amt / P[i]; }
      } else {
        const shs = st.sh * Math.min(-x, 1), amt = shs * P[i];
        if (amt >= 0.005) { st.sh -= shs; st.cash += amt; }
      }
    }
    return forced;
  }
  const valueOf = (ctx, st, i) => st.cash + st.sh * ctx.P[i];


  /**
   * Strategy Lab strategies. Each holds a target leverage (stock / portfolio value) and, every
   * month after the $1 arrives, rebalances to it (buying with cash or debt, or selling).
   * target(ctx, i, k, current, state) returns this month's target given the previous one (state is
   * the player state after the $1 arrived: { cash, sh }). Optional begin(s) runs before each run.
   */
  const STRATEGIES = [
    {
      id: "each-dollar",
      name: "Invest each dollar as it comes in",
      describe: "Put each month's income into the index the month it arrives. Never borrows or sells.",
      start: 1, target: () => 1,
    },
    {
      id: "always-150",
      name: "Always stay 150% leveraged",
      describe: "Every month, borrow or sell so stock is 1.5x your portfolio value.",
      start: MAX_LEVERAGE, target: () => MAX_LEVERAGE,
    },
    {
      id: "dip-150-record-minus-5",
      name: "Lever up after drops, trim at records",
      describe: "Start at 100%. When the index falls more than 5% in a month, go to 150% leverage. " +
        "When it closes at an all-time record, cut leverage by 5 points (e.g. 150% to 145%, not below 0%). " +
        "Otherwise keep leverage where it is.",
      start: 1,
      target: (ctx, i, k, cur) => {
        if (i > 0 && ctx.P[i] / ctx.P[i - 1] - 1 < -0.05) return MAX_LEVERAGE;
        if (ctx.P[i] >= ctx.ath[i]) return Math.max(0, cur - 0.05);
        return cur;
      },
    },
  ];

  /**
   * A target-leverage strategy advanced one month at a time from start month s (used live in the
   * game and by runTarget). step(k) runs month k and returns the portfolio value after it.
   */
  function targetRunner(ctx, s, strat) {
    const st = newState();
    const P = ctx.P;
    let lev = strat.start;
    if (strat.begin) strat.begin(s);
    const r = {
      st, growth: 1, prev: 0,
      step(k) {
        const i = s + k;
        stepMonth(ctx, st, i, k, 0, true);         // growth, interest, margin check, income arrives
        if (st.bankrupt) { r.growth = 0; return 0; }
        // Time-weighted return: this month's growth on last month's value, before the new income.
        if (k) r.growth *= (st.cash + st.sh * P[i] - st.income) / r.prev;
        lev = Math.max(0, Math.min(MAX_LEVERAGE, strat.target(ctx, i, k, lev, st)));
        const e = st.cash + st.sh * P[i];
        if (e > 0) {                                // rebalance stock to lev x portfolio value
          const want = lev * e;
          st.cash -= want - st.sh * P[i];
          st.sh = want / P[i];
        }
        return (r.prev = st.cash + st.sh * P[i]);
      },
    };
    return r;
  }

  /** Run a target-leverage strategy over months [s, s+n): final value and time-weighted annual return. */
  function runTarget(ctx, s, n, strat) {
    const r = targetRunner(ctx, s, strat);
    let v = 0;
    for (let k = 0; k < n && !r.st.bankrupt; k++) v = r.step(k);
    return { value: r.st.bankrupt ? 0 : v, annualReturn: Math.pow(Math.max(0, r.growth), 12 / (n - 1)) - 1 };
  }

  /** A crowd of m random players advanced month by month alongside a live game. */
  function crowd(ctx, s, n, m, seed) {
    const r = rng(seed);
    const players = Array.from({ length: m }, newState);
    const values = new Float64Array(m);
    return {
      m,
      step(k) {
        const i = s + k;
        for (let j = 0; j < m; j++) {
          stepMonth(ctx, players[j], i, k, 2 * r() - 1, k === n - 1);
          values[j] = valueOf(ctx, players[j], i);
        }
        return values;
      },
      values,
    };
  }

  /** Percentile (0-100) of value v within sorted sample arr[off .. off+m): ties count half. */
  function percentile(arr, v, off = 0, m = arr.length - off) {
    const tol = Math.abs(v) * 1e-9;
    let lo = off, hi = off + m;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (arr[mid] < v - tol) lo = mid + 1; else hi = mid; }
    const below = lo - off;
    let eq = lo;
    hi = off + m;
    while (eq < hi) { const mid = (eq + hi) >> 1; if (arr[mid] <= v + tol) eq = mid + 1; else hi = mid; }
    return (100 * (below + 0.5 * (eq - lo))) / m;
  }

  function quantile(sortedArr, q, off = 0, m = sortedArr.length - off) {
    const x = q * (m - 1), a = Math.floor(x), b = Math.min(m - 1, a + 1);
    return sortedArr[off + a] + (sortedArr[off + b] - sortedArr[off + a]) * (x - a);
  }

  function grade(pct) {
    if (pct >= 95) return "A+";
    if (pct >= 85) return "A";
    if (pct >= 70) return "B";
    if (pct >= 50) return "C";
    if (pct >= 30) return "D";
    return "F";
  }


  root.Sim = { MAX_LEVERAGE, rng, prepare, incomeAt, stepMonth, playGame, crowd, percentile, quantile, grade,
    STRATEGIES, runTarget, targetRunner };
})(typeof globalThis !== "undefined" ? globalThis : self);
