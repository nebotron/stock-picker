"use strict";
/*
 * Simulation engine shared by the game, the Strategy Lab and the worker.
 * No DOM access, so it also runs inside a Web Worker.
 *
 * Rules match the game: in month k of a run starting at index s (i = s + k),
 *   1. if k > 0: shares grow by that month's dividend (always reinvested); positive cash earns
 *      last month's risk-free rate, a loan (negative cash) costs that rate + LOAN_SPREAD
 *   2. $1 arrives in cash (paying down any loan)
 *   3. the strategy decides: invest all cash (true), hold (false), or rebalance stock to a
 *      target leverage L x net worth (a number, borrowing if needed, at most MAX_LEVERAGE)
 * Final value = net worth = cash + shares * price at the last month (0 if bankrupt).
 */
(function (root) {
  const LOAN_SPREAD = 0.02;    // loans cost the risk-free rate + 2% annualized (about 0.165% a month)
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

  /** Precompute per-month factors. Settings default to the game's: historical rate, dividends. */
  function prepare(data, settings = {}) {
    settings = { apy: "hist", div: true, ...settings };
    const n = data.price.length;
    const P = Float64Array.from(data.price);
    const divf = new Float64Array(n);
    const cashf = new Float64Array(n);
    const loanf = new Float64Array(n);
    const ath = new Float64Array(n);
    let hi = 0;
    for (let i = 0; i < n; i++) {
      divf[i] = settings.div ? 1 + data.dividend[i] / 12 / P[i] : 1;
      const annual = settings.apy === "hist" ? data.rate[i] / 100 : settings.apy;
      cashf[i] = Math.pow(1 + annual, 1 / 12);
      loanf[i] = Math.pow(1 + annual + LOAN_SPREAD, 1 / 12);
      hi = Math.max(hi, P[i]);
      ath[i] = hi;
    }
    return { P, divf, cashf, loanf, ath, n, settings, smaCache: {} };
  }

  function sma(ctx, len) {
    if (ctx.smaCache[len]) return ctx.smaCache[len];
    const out = new Float64Array(ctx.n);
    let sum = 0;
    for (let i = 0; i < ctx.n; i++) {
      sum += ctx.P[i];
      if (i >= len) sum -= ctx.P[i - len];
      out[i] = sum / Math.min(i + 1, len);
    }
    return (ctx.smaCache[len] = out);
  }

  /** Strategy catalog. Each returns decide(i, k, cash) -> invest all savings now? */
  const STRATEGIES = {
    monthly: {
      name: "Buy every month",
      describe: () => "Invest each $1 the month it arrives.",
      make: () => () => true,
    },
    dip: {
      name: "Buy the dip",
      param: { label: "Buy when below", min: 50, max: 99, step: 1, def: 90, fmt: (v) => v + "% of record high" },
      describe: (v) => `Hold cash until the index is below ${v}% of its all-time high, then invest all savings.`,
      make: (ctx, v) => { const t = v / 100; return (i) => ctx.P[i] < t * ctx.ath[i]; },
    },
    ma: {
      name: "Below moving average",
      param: { label: "Average length", min: 2, max: 36, step: 1, def: 12, fmt: (v) => v + " months" },
      describe: (v) => `Invest all savings whenever the index is below its ${v}-month moving average.`,
      make: (ctx, v) => { const m = sma(ctx, v); return (i) => ctx.P[i] < m[i]; },
    },
    saveup: {
      name: "Save up, then invest",
      param: { label: "Invest when savings reach", min: 2, max: 60, step: 1, def: 12, fmt: (v) => "$" + v },
      describe: (v) => `Let cash pile up and invest it all once savings reach $${v}.`,
      make: (ctx, v) => (i, k, cash) => cash >= v - 1e-9,
    },
    random: {
      name: "Random",
      param: { label: "Chance of investing each month", min: 5, max: 95, step: 5, def: 50, fmt: (v) => v + "%" },
      describe: (v) => `Each month, invest all savings with a ${v}% chance (averaged over 25 random runs).`,
      make: (ctx, v, seed) => { const r = rng(seed); const p = v / 100; return () => r() < p; },
      runs: 25,
    },
    lever: {
      name: "Leveraged, every month",
      param: { label: "Leverage", min: 1, max: MAX_LEVERAGE, step: 0.05, def: MAX_LEVERAGE, fmt: (v) => (+v).toFixed(2) + "x" },
      describe: (v) => `Each month, invest everything and borrow so stock is ${(+v).toFixed(2)}x your net worth ` +
        `(loan at the risk-free rate plus about 0.17% a month).`,
      make: (ctx, v) => () => +v,
    },
    never: {
      name: "Never invest",
      describe: () => "Keep everything in savings.",
      make: () => () => false,
    },
  };

  /** Run one decision rule over [s, s+n). Returns final portfolio value. */
  function run(ctx, s, n, decide) {
    const { P, divf, cashf, loanf } = ctx;
    let cash = 0, sh = 0;
    for (let k = 0; k < n; k++) {
      const i = s + k;
      if (k) { sh *= divf[i]; cash *= cash >= 0 ? cashf[i - 1] : loanf[i - 1]; }
      cash += 1;
      const d = decide(i, k, cash);
      if (typeof d === "number") {
        const eq = cash + sh * P[i];
        if (eq <= 0) return 0;                                  // bankrupt
        const target = Math.min(d, MAX_LEVERAGE) * eq;          // stock value wanted
        cash -= target - sh * P[i];
        sh = target / P[i];
      } else if (cash > 0 && d) { sh += cash / P[i]; cash = 0; }
    }
    return Math.max(0, cash + sh * P[s + n - 1]);
  }

  /**
   * Replay a player's game exactly as the game plays it, from the start index, length and the
   * list of monthly decisions (x in [-1, 1], index = month, 0-based). Used to verify saved
   * sessions. Each month k (i = s + k):
   *   1. k > 0: dividends reinvested; cash earns / loan costs last month's rate
   *   2. k > 0: margin check: net worth <= 0 -> bankrupt (game over); stock > 1.5x net worth ->
   *      sell down to 1.5x
   *   3. $1 arrives
   *   4. decision (not in the last month): x > 0 buys x * buying power, where buying power =
   *      max(0, 1.5 x net worth - stock); x < 0 sells -x of the stock. Trades under $0.005 are skipped.
   * Returns { final, bankrupt, marginCalls, interestPaid, trace: [{ m, price, cash, stock, value }] }.
   */
  function playGame(ctx, s, n, decisions) {
    const { P, divf, cashf, loanf } = ctx;
    let cash = 0, sh = 0, interestPaid = 0, bankrupt = false;
    const marginCalls = [], trace = [];
    for (let k = 0; k < n; k++) {
      const i = s + k;
      if (k) {
        sh *= divf[i];
        if (cash >= 0) cash *= cashf[i - 1];
        else { const before = cash; cash *= loanf[i - 1]; interestPaid += before - cash; }
        if (sh > 0) {
          const e = cash + sh * P[i];
          if (e <= 0) {
            marginCalls.push({ m: k, amt: sh * P[i] });
            cash = e; sh = 0; bankrupt = true;
            trace.push({ m: k, price: P[i], cash, stock: 0, value: cash });
            break;
          }
          const over = sh * P[i] - MAX_LEVERAGE * e;
          if (over > 1e-9) { sh -= over / P[i]; cash += over; marginCalls.push({ m: k, amt: over }); }
        }
      }
      cash += 1;
      const x = k < n - 1 ? Math.max(-1, Math.min(1, +decisions[k] || 0)) : 0;
      if (x > 0) {
        const bp = Math.max(0, MAX_LEVERAGE * (cash + sh * P[i]) - sh * P[i]);
        const amt = Math.min(x * bp, bp);
        if (amt >= 0.005) { cash -= amt; sh += amt / P[i]; }
      } else if (x < 0) {
        const shs = sh * -x, amt = shs * P[i];
        if (amt >= 0.005) { sh -= shs; cash += amt; }
      }
      trace.push({ m: k, price: P[i], cash, stock: sh * P[i], value: cash + sh * P[i] });
    }
    return { final: trace[trace.length - 1].value, bankrupt, marginCalls, interestPaid, trace };
  }

  /** Final value of a catalog strategy, averaging random ones over several seeds. */
  function runStrategy(ctx, s, n, key, value) {
    const st = STRATEGIES[key];
    const runs = st.runs || 1;
    let tot = 0;
    for (let r = 0; r < runs; r++) tot += run(ctx, s, n, st.make(ctx, value, 7919 * (s + 1) + r * 104729));
    return tot / runs;
  }

  /**
   * Random players: each draws its own p ~ U(0,1) and invests all savings with probability p
   * each month. Returns sorted final values (Float64Array of length m).
   */
  function randomFinals(ctx, s, n, m, seed) {
    const { P, divf, cashf } = ctx;
    const r = rng(seed);
    const out = new Float64Array(m);
    for (let j = 0; j < m; j++) {
      const p = r();
      let cash = 0, sh = 0;
      for (let k = 0; k < n; k++) {
        const i = s + k;
        if (k) { sh *= divf[i]; cash *= cashf[i - 1]; }
        cash += 1;
        if (r() < p) { sh += cash / P[i]; cash = 0; }
      }
      out[j] = cash + sh * P[s + n - 1];
    }
    out.sort();
    return out;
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

  /**
   * History-wide sweep: for every start month, the buy-every-month value and m sorted random
   * finals. onProgress(fraction) is called periodically.
   */
  function sweep(data, settings, years, m, onProgress) {
    const ctx = prepare(data, settings);
    const n = years * 12;
    const periods = ctx.n - n + 1;
    const dca = new Float64Array(periods);
    const rand = new Float64Array(periods * m);
    const monthly = STRATEGIES.monthly.make();
    for (let s = 0; s < periods; s++) {
      dca[s] = run(ctx, s, n, monthly);
      rand.set(randomFinals(ctx, s, n, m, 1000003 + s), s * m);
      if (onProgress && s % 40 === 0) onProgress(s / periods);
    }
    return { periods, n, m, dca, rand };
  }

  root.Sim = { LOAN_SPREAD, MAX_LEVERAGE, rng, prepare, run, runStrategy, randomFinals, percentile, quantile, grade, sweep, playGame, STRATEGIES };
})(typeof globalThis !== "undefined" ? globalThis : self);
