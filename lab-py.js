"use strict";
/*
 * Strategy Lab: run a strategy written in Python (Pyodide) through the same rules engine as the
 * built-in strategies (Sim.targetRunner). The player's code defines
 * target(prices, borrow_rate, savings_rate, cash, equities), called every month after the income
 * arrives with those named inputs; it returns the leverage to rebalance to. Used by lab-worker.js in the
 * browser and also loads in Node (with the pyodide npm package) for checks.
 */
(function (root) {
  const PYODIDE_VERSION = "314.0.8";
  const PYODIDE_URL = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`;

  // Python side: the per-month entry point that calls the player's target() with named inputs.
  const HISTORY = 120;                    // months of price history handed to target()
  const HARNESS = String.raw`
import math as _math

def _begin():
    pass

def _step(i, k, lev, cash, stock):
    r = target(
        prices=_P[max(0, i - ${HISTORY - 1}):i + 1],   # last ${HISTORY} months, oldest first; prices[-1] is now
        borrow_rate=_R[i] / 100,
        savings_rate=_S[i] / 100,
        cash=cash,
        equities=stock,
    )
    if r is None: return lev
    if isinstance(r, bool) or not isinstance(r, (int, float)):
        raise TypeError(f"target() must return a number (the leverage), got {type(r).__name__}")
    r = float(r)
    if not _math.isfinite(r): raise ValueError(f"target() returned {r}")
    return r
`;

  const SIGNATURE = "def target(prices, borrow_rate, savings_rate, cash, equities):";

  /** Starter programs for the editor. builtin: the Sim.STRATEGIES id each one reproduces exactly. */
  const EXAMPLES = [
    {
      id: "dip", label: "Lever up after drops, trim at highs",
      code: `# Your strategy, in Python. target() runs every month, after the income arrives, and
# returns the leverage to rebalance to: equities / (cash + equities).
#   0 = all cash, 1 = fully invested, 1.5 = the maximum (debt = half your value).
#   Return None to keep last month's target.
#
# It gets these named inputs:
#   prices        the index level for the last ${HISTORY} months, oldest first: prices[-1] is
#                 this month, prices[-13] a year ago (fewer than ${HISTORY} before 1910)
#   borrow_rate   what debt costs now, per year, as a fraction (0.07 = 7%);
#                 each month you pay borrow_rate / 12 on what you owe
#   savings_rate  what cash earns now, per year, as a fraction; each month
#                 your cash earns savings_rate / 12
#   cash          your cash after this month's income arrives (negative when you owe)
#   equities      the value of your stock
#
# Optional: NAME names your strategy in the table; START is the leverage
# before the first month (default 1).

NAME = "Lever up after drops, trim at highs"

${SIGNATURE}
    leverage = equities / (cash + equities)
    if len(prices) > 1 and prices[-1] / prices[-2] - 1 < -0.05:
        return 1.5                           # fell more than 5% this month
    if prices[-1] >= max(prices):
        return max(0, leverage - 0.05)       # highest in ${HISTORY / 12} years: trim
    return None                              # otherwise keep last month's target
`,
    },
    {
      id: "trend", label: "Trend following (10-month average)",
      code: `NAME = "Trend following: 150% above the 10-month average, 50% below"

${SIGNATURE}
    if len(prices) < 10:
        return 1.0
    average = sum(prices[-10:]) / 10
    return 1.5 if prices[-1] > average else 0.5
`,
    },
    {
      id: "rates", label: "Borrow only when debt is cheap",
      code: `NAME = "150% when borrowing costs under 5% a year, else 100%"

${SIGNATURE}
    return 1.5 if borrow_rate < 0.05 else 1.0
`,
    },
    {
      id: "drawdown", label: "Buy big falls",
      code: `NAME = "150% when the index is 20% or more below its 10-year high, else 100%"

${SIGNATURE}
    drawdown = prices[-1] / max(prices) - 1
    return 1.5 if drawdown <= -0.20 else 1.0
`,
    },
    {
      id: "each-dollar", builtin: "each-dollar", label: "Invest each dollar as it comes in",
      code: `NAME = "Invest each dollar as it comes in"

${SIGNATURE}
    return 1.0
`,
    },
    {
      id: "always-150", builtin: "always-150", label: "Always stay 150% leveraged",
      code: `NAME = "Always stay 150% leveraged"
START = 1.5

${SIGNATURE}
    return 1.5
`,
    },
  ];

  /** Load the market data into Python once. */
  function installData(py, data, ctx) {
    py.globals.set("_P", py.toPy(Array.from(ctx.P)));
    py.globals.set("_S", py.toPy(data.save));
    py.globals.set("_R", py.toPy(data.margin));
  }

  /**
   * Run the player's code over every start month. Returns { name, start, returns: Float64Array of
   * annualized returns per start, values: final portfolio values per start, bankrupt }. Throws on Python errors (with month context).
   */
  function run(py, ctx, code, months, onProgress) {
    py.runPython(HARNESS, { filename: "<lab>" });
    for (const g of ["target", "NAME", "START"]) if (py.globals.has(g)) py.globals.delete(g);
    py.runPython(code, { filename: "strategy.py" });
    if (!py.globals.has("target")) throw new Error("Define a function target(prices, borrow_rate, savings_rate, cash, equities) that returns the leverage for this month.");
    const name = py.globals.has("NAME") ? String(py.globals.get("NAME")) : "Your strategy";
    let start = 1;
    if (py.globals.has("START")) {
      start = Number(py.globals.get("START"));
      if (!Number.isFinite(start)) throw new Error("START must be a number (the leverage in the first month).");
    }
    const step = py.globals.get("_step"), begin = py.globals.get("_begin");
    const P = ctx.P;
    let where = null;
    const strat = {
      start,
      begin: () => begin(),
      target: (c, i, k, cur, st) => {
        where = { i, k };
        return step(i, k, cur, st.cash, st.sh * P[i]);
      },
    };
    const starts = ctx.n - months + 1;
    const returns = new Float64Array(starts), values = new Float64Array(starts);
    let bankrupt = 0;
    try {
      for (let s = 0; s < starts; s++) {
        const r = Sim.runTarget(ctx, s, months, strat);
        returns[s] = r.annualReturn;
        values[s] = r.value;
        if (r.value === 0) bankrupt++;
        if (onProgress && (s % 25 === 0 || s === starts - 1)) onProgress((s + 1) / starts);
      }
    } catch (e) {
      if (where) e.where = where;
      throw e;
    } finally {
      step.destroy(); begin.destroy();
    }
    return { name, start, returns, values, bankrupt };
  }

  /** A Python error trimmed to the frames in the player's code. */
  function cleanError(e) {
    const msg = String((e && e.message) || e);
    const lines = msg.split("\n");
    if (!lines[0].startsWith("Traceback")) return msg;
    const out = [lines[0]];
    for (let j = 1; j < lines.length; j++) {
      const L = lines[j];
      if (/^\s+File "/.test(L)) {
        const keep = L.includes('"strategy.py"');
        if (keep) out.push(L);
        while (j + 1 < lines.length && /^\s{4,}/.test(lines[j + 1]) && !/^\s+File "/.test(lines[j + 1])) {
          j++;
          if (keep) out.push(lines[j]);
        }
      } else if (L.trim()) out.push(L);
    }
    if (out.length === 2) out.shift();     // no frames in the player's code: just the error
    let text = out.join("\n");
    if (/target\(\) (got an unexpected keyword argument|missing \d+ required)/.test(text))
      text += "\n\ntarget() is called with these named inputs:\n    " + SIGNATURE;
    return text;
  }

  root.LabPy = { PYODIDE_VERSION, PYODIDE_URL, HISTORY, SIGNATURE, HARNESS, EXAMPLES, installData, run, cleanError };
})(typeof globalThis !== "undefined" ? globalThis : self);
