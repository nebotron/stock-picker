"use strict";
/*
 * Strategy Lab: run a strategy written in Python (Pyodide) through the same rules engine as the
 * built-in strategies (Sim.targetRunner). The player's code defines target(m), called every month
 * after the $1 arrives; it returns the leverage to rebalance to. Used by lab-worker.js in the
 * browser and also loads in Node (with the pyodide npm package) for checks.
 */
(function (root) {
  const PYODIDE_VERSION = "314.0.8";
  const PYODIDE_URL = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`;

  // Python side: the month object handed to target(m), and the per-month entry point.
  const HARNESS = String.raw`
import math as _math

class Prices:
    """Index levels from Jan 1900 through the current month (no peeking ahead)."""
    __slots__ = ("_end",)
    def __init__(self, end): self._end = end
    def __len__(self): return self._end
    def __iter__(self): return iter(_P[:self._end])
    def __getitem__(self, j):
        n = self._end
        if isinstance(j, slice):
            a, b, c = j.indices(n)
            return [_P[x] for x in range(a, b, c)]
        if j < 0: j += n
        if not 0 <= j < n: raise IndexError("price index out of range (only months up to now are known)")
        return _P[j]
    def __repr__(self): return f"<{self._end} monthly prices, last {_P[self._end - 1]:.2f}>"

class Month:
    __slots__ = ("_i", "month", "leverage", "cash", "stock", "value", "memory")
    def __init__(self, i, k, lev, cash, stock):
        self._i = i
        self.month = k                 # months since this run started (0 = first month)
        self.leverage = lev            # your target leverage last month (1.0 in month 0 unless START is set)
        self.cash = cash               # cash after this month's $1 arrived (negative = debt)
        self.stock = stock             # value of your stock
        self.value = cash + stock      # portfolio value
        self.memory = _MEM             # dict kept from month to month within one run
    @property
    def price(self): return _P[self._i]
    @property
    def prev_price(self): return _P[self._i - 1] if self._i else None
    @property
    def change(self):
        i = self._i
        return _P[i] / _P[i - 1] - 1 if i else 0.0
    @property
    def prices(self): return Prices(self._i + 1)
    @property
    def high(self): return _H[self._i]
    @property
    def at_record(self): return _P[self._i] >= _H[self._i]
    @property
    def drawdown(self): return _P[self._i] / _H[self._i] - 1
    @property
    def dividend_yield(self): return _D[self._i] / _P[self._i]
    @property
    def savings_rate(self): return _S[self._i] / 100
    @property
    def margin_rate(self): return _R[self._i] / 100
    def __repr__(self):
        return (f"<month {self.month}: price {self.price:.2f}, change {self.change:+.2%}, "
                f"leverage {self.leverage:.2f}, value {self.value:.2f}>")

_MEM = {}

def _begin():
    global _MEM
    _MEM = {}

def _step(i, k, lev, cash, stock):
    r = target(Month(i, k, lev, cash, stock))
    if r is None: return lev
    if isinstance(r, bool) or not isinstance(r, (int, float)):
        raise TypeError(f"target(m) must return a number (the leverage), got {type(r).__name__}")
    r = float(r)
    if not _math.isfinite(r): raise ValueError(f"target(m) returned {r}")
    return r
`;

  /** Starter programs for the editor. builtin: the Sim.STRATEGIES id each one reproduces. */
  const EXAMPLES = [
    {
      id: "dip", builtin: "dip-150-record-minus-5", label: "Lever up after drops, trim at records",
      code: `# Your strategy, in Python. target(m) runs every month, after the $1 arrives,
# and returns the leverage to rebalance to: stock / portfolio value.
#   0 = all cash, 1 = fully invested, 1.5 = the maximum (debt = half your value).
# Return None to keep last month's leverage.
#
# m.month           months since the start of this run (0, 1, 2, ...)
# m.price           index level this month;  m.prev_price  last month's
# m.change          this month's change, e.g. -0.06 for a 6% drop
# m.prices          every month's index level from 1900 to now: m.prices[-13] is a year ago
# m.high            record high so far;  m.at_record  True at a new record
# m.drawdown        how far below the record, e.g. -0.25
# m.dividend_yield, m.savings_rate, m.margin_rate   annual, as fractions (0.05 = 5%)
# m.leverage        your target last month;  m.cash, m.stock, m.value  your account
# m.memory          a dict that is kept from month to month within one run
#
# NAME names your strategy in the table; START is the leverage before month 0 (default 1).

NAME = "Lever up after drops, trim at records"
START = 1.0

def target(m):
    if m.change < -0.05:          # fell more than 5% this month
        return 1.5
    if m.at_record:               # new all-time high
        return max(0, m.leverage - 0.05)
    return m.leverage             # otherwise keep it
`,
    },
    {
      id: "trend", label: "Trend following (10-month average)",
      code: `NAME = "Trend following: 150% above the 10-month average, 50% below"

def target(m):
    if len(m.prices) < 10:
        return 1.0
    average = sum(m.prices[-10:]) / 10
    return 1.5 if m.price > average else 0.5
`,
    },
    {
      id: "rates", label: "Borrow only when debt is cheap",
      code: `NAME = "150% when the margin rate is under the dividend yield + 3 points, else 100%"

def target(m):
    if m.margin_rate < m.dividend_yield + 0.03:
        return 1.5
    return 1.0
`,
    },
    {
      id: "memory", label: "Using m.memory: buy the dip, then wait",
      code: `NAME = "After a 20% drawdown go to 150% for two years, else 100%"

def target(m):
    if m.drawdown < -0.20 and "until" not in m.memory:
        m.memory["until"] = m.month + 24       # remember when to stop
    if m.memory.get("until", -1) > m.month:
        return 1.5
    m.memory.pop("until", None)
    return 1.0
`,
    },
    {
      id: "each-dollar", builtin: "each-dollar", label: "Invest each dollar as it comes in",
      code: `NAME = "Invest each dollar as it comes in"

def target(m):
    return 1.0
`,
    },
    {
      id: "always-150", builtin: "always-150", label: "Always stay 150% leveraged",
      code: `NAME = "Always stay 150% leveraged"
START = 1.5

def target(m):
    return 1.5
`,
    },
  ];

  /** Load the market data into Python once. */
  function installData(py, data, ctx) {
    py.globals.set("_P", py.toPy(Array.from(ctx.P)));
    py.globals.set("_H", py.toPy(Array.from(ctx.ath)));
    py.globals.set("_D", py.toPy(data.dividend));
    py.globals.set("_S", py.toPy(data.save));
    py.globals.set("_R", py.toPy(data.margin));
  }

  /**
   * Run the player's code over every start month. Returns { name, returns: Float64Array of
   * annualized returns per start, bankrupt }. Throws on Python errors (with month context).
   */
  function run(py, ctx, code, months, onProgress) {
    py.runPython(HARNESS, { filename: "<lab>" });
    for (const g of ["target", "NAME", "START"]) if (py.globals.has(g)) py.globals.delete(g);
    py.runPython(code, { filename: "strategy.py" });
    if (!py.globals.has("target")) throw new Error("Define a function target(m) that returns the leverage for this month.");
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
    const returns = new Float64Array(starts);
    let bankrupt = 0;
    try {
      for (let s = 0; s < starts; s++) {
        const r = Sim.runTarget(ctx, s, months, strat);
        returns[s] = r.annualReturn;
        if (r.value === 0) bankrupt++;
        if (onProgress && (s % 25 === 0 || s === starts - 1)) onProgress((s + 1) / starts);
      }
    } catch (e) {
      if (where) e.where = where;
      throw e;
    } finally {
      step.destroy(); begin.destroy();
    }
    return { name, start, returns, bankrupt };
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
    return out.join("\n");
  }

  root.LabPy = { PYODIDE_VERSION, PYODIDE_URL, HARNESS, EXAMPLES, installData, run, cleanError };
})(typeof globalThis !== "undefined" ? globalThis : self);
