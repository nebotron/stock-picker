"use strict";

/* ---------- Constants & helpers ---------- */

const WINDOW_MONTHS = 180;          // price chart shows a trailing 15-year window
const MIN_HISTORY = 60;             // random games start with ≥60 months of visible history
const MIN_MONTHS_LEFT = 120;        // ...and at least 120 months of data still ahead
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/* ---------- State ---------- */

let DATA = null;       // { start: "1900-01", price: [], dividend: [] }
let startYear = 1900, startMonth = 0;
let cfg = null;        // game configuration
let g = null;          // live game state
let lastTick = 0;      // time of the last month change (for the scroll animation)
const ANIM_MS = 380;
let reveal = false;    // show real dates (after game ends or if not blind)
const view = { yMin: null, yMax: null };
const hover = { price: null };
const CROWD_SIZE = 1000;   // random players shown in the histogram
let GAME_CTX = null;       // Sim.prepare(DATA)

function dateLabel(i) {
  const m = startMonth + i;
  return MONTHS[m % 12] + " " + (startYear + Math.floor(m / 12));
}
function yearOf(i) { return startYear + Math.floor((startMonth + i) / 12); }
function monthOf(i) { return (startMonth + i) % 12; }

/* ---------- Game logic ---------- */

function newGame(config) {
  cfg = config;
  reveal = false;
  const s = cfg.s;
  g = {
    idx: s,
    cash: 0, shares: 0,      // player; negative cash is a loan
    interestPaid: 0, peakLev: 0, bankrupt: false,
    bmShares: 0,             // benchmark: invests all its income immediately
    saveCash: 0,             // baseline: never invests
    contributed: 0,
    hist: [],
    trades: [],
    investedFracSum: 0,
    over: false,
    decisions: [],           // one per month: { m, x, amt } (amt: + bought / - sold, dollars)
    crowd: Sim.crowd(GAME_CTX, s, cfg.n, CROWD_SIZE, cfg.crowdSeed),
    lev150: Sim.targetRunner(GAME_CTX, s, Sim.STRATEGIES.find((t) => t.id === "always-150")),
    lev150Value: 0,
  };
  view.yMin = view.yMax = null;
  History.start(cfg, progressSnapshot);
  g.lev150Value = g.lev150.step(0);
  deposit();
  g.crowd.step(0);
  lastTick = performance.now();
  $("invest-amt").value = "1.00";
  $("price-title").textContent = "Mystery index (start = 100)";
  updateUI();
}

const price = (i) => DATA.price[i];
// Cash earns a typical high-yield savings rate; debt costs a typical retail margin rate (annual).
// Both are nominal annual rates; the month's growth factors come from Sim.prepare (1 + annual / 12).
const annualRate = (i) => DATA.save[i] / 100;
const loanRate = (i) => DATA.margin[i] / 100;
const monthlyRate = (i) => GAME_CTX.cashf[i];
const monthlyLoanRate = (i) => GAME_CTX.loanf[i];


const equity = () => g.cash + g.shares * price(g.idx);
const leverage = () => { const e = equity(); return e > 0 ? (g.shares * price(g.idx)) / e : 0; };
/** Most stock you can buy right now: all cash plus borrowing up to MAX_LEVERAGE x net worth. */
const buyingPower = () => Math.max(0, Sim.MAX_LEVERAGE * equity() - g.shares * price(g.idx));

/** Trade x in [-1, 1]: +1 buys the full buying power, -1 sells all stock, in between scales. */
function tradeAmount(x) {
  return x >= 0 ? x * buyingPower() : x * g.shares * price(g.idx);
}

/** This month's income: $1 in the first month, growing with inflation (CPI) after that. */
const income = () => Sim.incomeAt(GAME_CTX, cfg.s, g.idx);

function deposit() {
  const p = price(g.idx);
  const inc = income();
  g.cash += inc;
  g.saveCash += inc;
  g.contributed += inc;
  g.bmShares += inc / p;
  record();
  g.peakLev = Math.max(g.peakLev, leverage());
}

function record() {
  const p = price(g.idx);
  const k = g.idx - cfg.s;
  const inv = g.shares * p;
  g.hist[k] = {
    you: g.cash + inv,
    mkt: g.bmShares * p,
    lev: g.lev150Value,
    save: g.saveCash,
    contrib: g.contributed,
    invFrac: inv / (g.cash + inv || 1),
  };
  History.recordMonth(k, { price: p, cash: g.cash, stock: inv, netWorth: g.cash + inv, market: g.hist[k].mkt, savings: g.saveCash });
}

function buy(amount, silent) {
  if (!g || g.over) return;
  amount = Math.min(amount, buyingPower());
  if (amount < 0.005) return;
  g.cash -= amount;
  g.shares += amount / price(g.idx);
  if (!silent) g.trades.push({ i: g.idx, type: "buy", amt: amount });
  record();
  g.peakLev = Math.max(g.peakLev, leverage());
  updateUI();
}

/** Where the game stands now (saved with each progress save). */
function progressSnapshot() {
  const k = g.idx - cfg.s;
  const h = g.hist[k];
  const sorted = crowdSorted();
  const pct = Sim.percentile(sorted, h.you);
  return {
    month: k, monthsPlayed: k + 1, calendarMonth: History.monthKey(g.idx),
    netWorth: h.you, cash: g.cash, stock: g.shares * price(g.idx), contributed: h.contrib,
    investAllCash: h.mkt, always150: h.lev, randomMedian: Sim.quantile(sorted, 0.5),
    percentile: pct, investAllCashPercentile: Sim.percentile(sorted, h.mkt),
    always150Percentile: Sim.percentile(sorted, h.lev), grade: Sim.grade(pct),
    bankrupt: g.bankrupt, peakLeverage: g.peakLev, loanInterestPaid: g.interestPaid,
  };
}

/** The player's one decision for this month: trade x in [-1, 1], then move to the next month. */
function decide(x) {
  if (!g || g.over || g.bankrupt || g.idx >= cfg.s + cfg.n - 1) return;
  x = clamp(+x || 0, -1, 1);
  const before = g.shares * price(g.idx);
  trade(x);
  const amt = g.shares * price(g.idx) - before;
  g.decisions.push({ m: g.idx - cfg.s, x, amt: +amt.toFixed(6) });
  History.decision(g.idx - cfg.s, x, amt);
  advance();
}

function trade(x) {
  if (!g || g.over) return;
  x = clamp(x, -1, 1);
  if (x > 0) buy(tradeAmount(x));
  else if (x < 0) sell(-x);
}

function sell(fraction) {
  if (!g || g.over || g.shares <= 0) return;
  const sh = g.shares * fraction;
  const amt = sh * price(g.idx);
  if (amt < 0.005) return;
  g.shares -= sh;
  g.cash += amt;
  g.trades.push({ i: g.idx, type: "sell", amt });
  record();
  updateUI();
}

function advance() {
  if (!g || g.over) return;
  const last = cfg.s + cfg.n - 1;       // the last month of data
  if (g.idx >= last) return finish();
  g.investedFracSum += g.hist[g.idx - cfg.s].invFrac;
  g.idx++;
  const i = g.idx;
  {                                   // dividends are always reinvested
    const f = 1 + DATA.dividend[i] / 12 / price(i);   // dividends reinvested at this month's price
    g.shares *= f;
    g.bmShares *= f;
  }
  const r = monthlyRate(i - 1);       // cash earns last month's rate over the month
  if (g.cash >= 0) g.cash *= r;
  else {                              // a loan accrues interest at the margin rate
    const before = g.cash;
    g.cash *= monthlyLoanRate(i - 1);
    g.interestPaid += before - g.cash;
  }
  g.saveCash *= r;
  marginCheck();                      // the market moved: enforce the leverage cap first
  g.crowd.step(g.idx - cfg.s);
  g.lev150Value = g.lev150.step(g.idx - cfg.s);
  if (g.bankrupt) { record(); lastTick = performance.now(); updateUI(); return; }
  deposit();
  lastTick = performance.now();
  updateUI();
  if (g.idx >= last) setTimeout(finish, ANIM_MS + 250);
}

/** Enforce the leverage cap after the market moves: sell down to MAX_LEVERAGE, or go bankrupt. */
function marginCheck() {
  const p = price(g.idx);
  const e = equity();
  if (g.shares <= 0) return;
  if (e <= 0) {
    g.trades.push({ i: g.idx, type: "margin", amt: g.shares * p });
    History.marginCall(g.idx - cfg.s, g.shares * p);
    g.cash = e; g.shares = 0; g.bankrupt = true;
    setTimeout(finish, ANIM_MS + 250);
    return;
  }
  const over = g.shares * p - Sim.MAX_LEVERAGE * e;
  if (over > 1e-9) {
    g.shares -= over / p;
    g.cash += over;
    g.trades.push({ i: g.idx, type: "margin", amt: over });
    History.marginCall(g.idx - cfg.s, over);
  }
}

function finish() {
  if (g.over) return;
  g.over = true;
  reveal = true;
  $("price-title").textContent = `Revealed: S&P 500, ${dateLabel(cfg.s)} – ${dateLabel(g.idx)} (start = 100)`;
  g.investedFracSum += g.hist[g.idx - cfg.s].invFrac;
  updateUI();
  showResults();
}

/* ---------- UI updates ---------- */

function setVal(id, text, cls) {
  const el = $(id);
  el.textContent = text;
  el.classList.remove("up", "down");
  if (cls) el.classList.add(cls);
}

function updateUI() {
  if (!g) return;
  const h = g.hist[g.idx - cfg.s];
  const k = g.idx - cfg.s;
  const p = price(g.idx);

  setVal("s-rate-save", (annualRate(g.idx) * 100).toFixed(2) + "%");
  setVal("s-rate-debt", (loanRate(g.idx) * 100).toFixed(2) + "%");
  setVal("s-cash", fmtMoney(g.cash), g.cash < -0.005 ? "down" : null);
  setVal("s-cash-sub", `${g.cash < -0.005 ? "debt" : "savings"} · +${fmtMoney(income())} income`);
  setVal("s-equity", fmtMoney(g.shares * p));
  setVal("s-equity-sub", `${leverage().toFixed(2)}x leverage`);
  setVal("s-you", fmtMoney(h.you));
  setVal("s-you-sub", `${fmtMoney(h.contrib)} put in`);
  setVal("s-mkt", fmtMoney(h.mkt));
  const d = h.you - h.mkt;
  setVal("s-mkt-sub", `you're ${d >= 0 ? "ahead" : "behind"} by ${fmtMoney(Math.abs(d))}`, d >= 0 ? "up" : "down");
  const left = cfg.s + cfg.n - 1 - g.idx;
  setVal("s-month", reveal ? `Month ${k + 1} · ${dateLabel(g.idx)}`
    : `Month ${k + 1}` + (left < 24 ? ` · ${left} month${left === 1 ? "" : "s"} of data left` : ""));

  $("invest-amt").disabled = g.over || g.bankrupt;
  updateTradePreview();
  $("btn-results").hidden = !g.over;
  drawCrowd();
}

/** The amount in the box, capped to what's allowed: -(all stock) to +(buying power). */
function chosenAmount() {
  const raw = parseFloat($("invest-amt").value);
  const want = Number.isFinite(raw) ? raw : 0;
  const stock = g.shares * price(g.idx), bp = buyingPower();
  return { want, amt: clamp(want, -stock, bp), stock, bp };
}

/** Convert a dollar amount into the decision x in [-1, 1] that the rules engine and history use. */
function amountToX(amt, stock, bp) {
  if (amt > 0) return bp > 0 ? Math.min(1, amt / bp) : 0;
  if (amt < 0) return stock > 0 ? Math.max(-1, amt / stock) : 0;
  return 0;
}

function updateTradePreview() {
  if (!g) return;
  const { want, amt, stock, bp } = chosenAmount();
  let text;
  if (Math.abs(amt) < 0.005) text = g.cash > 0 ? `Hold: your ${fmtMoney(g.cash)} cash stays in savings` : "Hold";
  else if (amt > 0) {
    const borrow = Math.max(0, amt - Math.max(0, g.cash));
    text = `Buy ${fmtMoney(amt)} of stock` + (borrow >= 0.005 ? `, borrowing ${fmtMoney(borrow)}` : " from cash");
  } else text = `Sell ${fmtMoney(-amt)} of stock` + (g.cash < 0 ? " (repays debt first)" : "");
  if (Math.abs(want - amt) >= 0.005) text += want > amt ? " (capped at the 1.5x maximum)" : " (capped: that's all your stock)";
  $("trade-preview").textContent = text;
  $("trade-range").textContent = `Allowed: ${fmtMoney(-stock)} (sell everything) to ${fmtMoney(bp)} (1.5x leverage). Negative amounts sell.`;
  $("btn-next").disabled = g.over || g.bankrupt;
}

function flash(id) {
  const el = $(id);
  el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash");
}

/* ---------- Results ---------- */

const GRADE_WORDS = { "A+": "Outstanding", A: "Excellent", B: "Good", C: "Average", D: "Below average", F: "Poor" };

/** Random players' values this month (sorted), for the histogram and the final percentile. */
const crowdSorted = () => Float64Array.from(g.crowd.values).sort();

function showResults() {
  const h = g.hist[g.idx - cfg.s];
  const k = g.idx - cfg.s;
  const d = h.you - h.mkt;
  let headline;
  if (g.bankrupt) headline = `Wiped out by a margin call in month ${k + 1}`;
  else if (Math.abs(d) < 0.005 * h.mkt) headline = "Dead heat with investing all cash";
  else if (d > 0) headline = `You beat investing all cash by ${fmtMoney(d)} 🎉`;
  else headline = `Investing all cash beat you by ${fmtMoney(-d)}`;
  $("r-headline").textContent = headline;
  $("r-period").textContent =
    `${k + 1} months: ${dateLabel(cfg.s)} – ${dateLabel(g.idx)}. ` +
    `The index went from ${fmtNum(price(cfg.s))} to ${fmtNum(price(g.idx))} (plus dividends).`;

  const sorted = crowdSorted();
  const pct = (v) => Sim.percentile(sorted, v);
  const youPct = pct(h.you), mktPct = pct(h.mkt);
  const gr = Sim.grade(youPct);
  $("r-grade").textContent = gr;
  $("r-grade").dataset.grade = gr[0];
  $("r-grade-word").textContent = GRADE_WORDS[gr];
  $("r-grade-text").textContent =
    `You finished ahead of ${Math.round(youPct)}% of ${CROWD_SIZE.toLocaleString()} random players on the same months. ` +
    `Investing all cash with no debt finished ahead of ${Math.round(mktPct)}%.`;

  const randMed = Sim.quantile(sorted, 0.5);
  const tb = $("r-table");
  tb.innerHTML = "";
  const head = el("tr");
  for (const t of ["", "Portfolio value", "Percentile"]) head.append(el("th", null, t));
  tb.append(head);
  for (const [name, v, color, pc] of [
    ["You", h.you, css("--series-you"), ordinal(youPct)],
    ["Invest all cash, no debt", h.mkt, css("--series-mkt"), ordinal(mktPct)],
    ["Always 150% leveraged", h.lev, css("--series-lev"), ordinal(pct(h.lev))],
    ["Typical random player", randMed, css("--random"), "50th"],
  ]) {
    const tr = el("tr");
    const a = el("td");
    const key = el("i", "key"); key.style.background = color;
    a.append(key, name);
    tr.append(a, el("td", null, fmtMoney(v)), el("td", null, pc));
    tb.append(tr);
  }
  const foot = el("tr", "muted-row");
  foot.append(el("td", null, "Cash you put in"), el("td", null, fmtMoney(h.contrib)), el("td"));
  tb.append(foot);
  const margins = g.trades.filter((t) => t.type === "margin").length;
  $("r-note").textContent =
    `Peak leverage ${g.peakLev.toFixed(2)}x · debt interest paid ${fmtMoney(g.interestPaid)}` +
    (margins ? ` · ${margins} margin call${margins === 1 ? "" : "s"}` : "") + ".";

  // Save the finished session, with a replay of the decisions as a consistency check.
  const replay = Sim.playGame(GAME_CTX, cfg.s, k + 1, g.decisions.map((dd) => dd.x));
  History.finish({
    netWorth: h.you, investAllCash: h.mkt, always150: h.lev, savingsOnly: h.save, contributed: h.contrib,
    randomMedian: randMed, percentile: youPct, investAllCashPercentile: mktPct, grade: gr,
    bankrupt: g.bankrupt, monthsPlayed: k + 1, endMonth: History.monthKey(g.idx),
    peakLeverage: g.peakLev, loanInterestPaid: g.interestPaid, marginCalls: margins,
    replayMatches: Math.abs(replay.final - h.you) < 1e-6 * Math.max(1, Math.abs(h.you)),
  });
  $("results").showModal();
}

/** Bottom histogram: random players' portfolio values this month, with you and invest-all-cash marked. */
function drawCrowd() {
  if (!g) return;
  const h = g.hist[g.idx - cfg.s];
  const k = g.idx - cfg.s;
  const sorted = crowdSorted();
  const q = (f) => Sim.quantile(sorted, f);
  let lo = Math.min(q(0.005), h.you, h.mkt, h.lev), hi = Math.max(q(0.995), h.you, h.mkt, h.lev);
  const span0 = Math.max(q(0.995) - q(0.005), 0.5);
  lo = Math.max(lo, q(0.005) - span0 * 0.5); hi = Math.min(hi, q(0.995) + span0 * 0.5);
  const pad = Math.max((hi - lo) * 0.04, 0.05); lo -= pad; hi += pad;
  const bins = 36, edges = [], counts = new Array(bins).fill(0);
  for (let j = 0; j <= bins; j++) edges.push(lo + ((hi - lo) * j) / bins);
  for (const v of sorted) counts[clamp(Math.floor(((v - lo) / (hi - lo)) * bins), 0, bins - 1)]++;
  const youPct = Sim.percentile(sorted, h.you);
  $("crowd-title").textContent = `You vs. ${CROWD_SIZE.toLocaleString()} random players, month ${k + 1}`;
  $("crowd-sub").textContent =
    `Each month every random player invests a random amount between selling everything and the 1.5x maximum. ` +
    `You're ahead of ${Math.round(youPct)}% of them; investing all cash is ahead of ${Math.round(Sim.percentile(sorted, h.mkt))}%, ` +
    `always 150% leveraged ${Math.round(Sim.percentile(sorted, h.lev))}%.`;
  Charts.histogram($("crowd-hist"), $("crowd-tip"), {
    edges, counts,
    color: css("--random"),
    markers: [
      { x: h.mkt, label: "Invest all cash", color: css("--series-mkt") },
      { x: h.lev, label: "Always 150%", color: css("--series-lev") },
      { x: h.you, label: "You", color: css("--series-you") },
    ],
    xFmt: (v) => fmtMoney(v).replace(/\.00$/, ""),
    tipHead: (j) => `${fmtMoney(edges[j])} to ${fmtMoney(edges[j + 1])}`,
    tipRows: (j, f) => [[css("--random"), `${(f * 100).toFixed(1)}% of random players (${counts[j]})`]],
  });
}

function logTicks(min, max) {
  const out = [];
  const lo = Math.floor(Math.log10(min)), hi = Math.ceil(Math.log10(max));
  for (let e = lo; e <= hi; e++) {
    for (const m of [1, 2, 5]) {
      const v = m * Math.pow(10, e);
      if (v >= min && v <= max) out.push(v);
    }
  }
  return out.length >= 2 ? out : niceTicks(min, max, 4);
}

function ease(t) { return 1 - Math.pow(1 - t, 3); }

function animFrac(now) {
  return ease(clamp((now - lastTick) / ANIM_MS, 0, 1));
}

function drawPrice(now) {
  const { ctx, W, H } = setupCanvas($("price-chart"));
  if (!g) return;
  const pad = { l: 8, r: 64, t: 12, b: 24 };
  const pw = W - pad.l - pad.r, ph = H - pad.t - pad.b;
  const f = g.idx > 0 ? animFrac(now) : 1;
  const disp = g.idx - 1 + f;                     // animated "now" position
  const windowN = W < 520 ? 120 : WINDOW_MONTHS;
  const xEnd = disp + 1, xStart = xEnd - windowN;
  const norm = 100 / price(cfg.s);
  const val = (i) => price(i) * norm;
  const logOn = false;
  const tf = logOn ? Math.log : (v) => v;

  // Visible range & smoothed y-axis
  const i0 = Math.max(0, Math.floor(xStart));
  let lo = Infinity, hi = -Infinity;
  for (let i = i0; i <= g.idx; i++) { lo = Math.min(lo, val(i)); hi = Math.max(hi, val(i)); }
  const tLo = tf(lo), tHi = tf(hi), span = (tHi - tLo) || Math.abs(tHi) * 0.1 || 1;
  const targMin = tLo - span * 0.08, targMax = tHi + span * 0.08;
  if (view.yMin === null || view.logOn !== logOn) { view.yMin = targMin; view.yMax = targMax; view.logOn = logOn; }
  view.yMin += (targMin - view.yMin) * 0.12;
  view.yMax += (targMax - view.yMax) * 0.12;

  const X = (i) => pad.l + ((i - xStart) / (xEnd - xStart)) * pw;
  const Y = (v) => pad.t + (1 - (tf(v) - view.yMin) / (view.yMax - view.yMin)) * ph;

  // Grid + y labels (right side)
  const gridC = css("--grid"), txt2 = css("--text-secondary");
  ctx.font = "11px system-ui, sans-serif";
  ctx.lineWidth = 1;
  const vMin = logOn ? Math.exp(view.yMin) : view.yMin, vMax = logOn ? Math.exp(view.yMax) : view.yMax;
  const ticks = logOn ? logTicks(Math.max(vMin, 1e-6), vMax) : niceTicks(vMin, vMax, 5);
  ctx.textAlign = "left"; ctx.textBaseline = "middle";
  for (const t of ticks) {
    const y = Y(t);
    if (y < pad.t - 2 || y > pad.t + ph + 2) continue;
    ctx.strokeStyle = gridC;
    ctx.beginPath(); ctx.moveTo(pad.l, y + 0.5); ctx.lineTo(pad.l + pw, y + 0.5); ctx.stroke();
    ctx.fillStyle = txt2;
    ctx.fillText(fmtNum(t), pad.l + pw + 8, y);
  }

  // X labels: calendar years once revealed, otherwise month numbers every 24 months
  ctx.textAlign = "center"; ctx.textBaseline = "top";
  const yearStep = 2;   // calendar-year labels after the reveal
  for (let i = Math.ceil(xStart); i <= g.idx; i++) {
    const rel = i - cfg.s;
    let label = null;
    if (reveal) {
      if (monthOf(i) === 0 && yearOf(i) % yearStep === 0) label = String(yearOf(i));
    } else if (rel % 24 === 0) {
      label = rel >= 0 ? `Mo ${rel + 1}` : `−${-rel} mo`;
    }
    if (!label) continue;
    const x = X(i);
    if (x < pad.l + 12 || x > pad.l + pw - 12) continue;
    ctx.strokeStyle = gridC;
    ctx.beginPath(); ctx.moveTo(x + 0.5, pad.t + ph); ctx.lineTo(x + 0.5, pad.t + ph + 4); ctx.stroke();
    ctx.fillStyle = txt2;
    ctx.fillText(label, x, pad.t + ph + 7);
  }

  ctx.save();
  ctx.beginPath(); ctx.rect(pad.l, 0, pw, H); ctx.clip();

  // Game start marker
  const sx = X(cfg.s);
  if (sx > pad.l && sx < pad.l + pw) {
    ctx.strokeStyle = "#555"; ctx.setLineDash([3, 4]);
    ctx.beginPath(); ctx.moveTo(sx + 0.5, pad.t); ctx.lineTo(sx + 0.5, pad.t + ph); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = txt2; ctx.textAlign = "left"; ctx.textBaseline = "top";
    ctx.fillText("game starts", sx + 5, pad.t + 2);
  }

  // Build points (last one animated)
  const pts = [];
  for (let i = i0; i <= g.idx - 1; i++) pts.push([X(i), Y(val(i)), i]);
  const prevI = Math.max(0, g.idx - 1);
  const headV = val(prevI) + (val(g.idx) - val(prevI)) * f;
  const head = [X(g.idx - 1 + f), Y(headV), g.idx];
  pts.push(head);

  // Area fill under the in-game part
  const priceC = css("--price");
  const grad = ctx.createLinearGradient(0, pad.t, 0, pad.t + ph);
  grad.addColorStop(0, "rgba(216,216,216,0.16)");
  grad.addColorStop(1, "rgba(216,216,216,0)");
  const gamePts = pts.filter((p) => p[2] >= cfg.s);
  if (gamePts.length > 1) {
    ctx.beginPath();
    ctx.moveTo(gamePts[0][0], pad.t + ph);
    for (const p of gamePts) ctx.lineTo(p[0], p[1]);
    ctx.lineTo(gamePts[gamePts.length - 1][0], pad.t + ph);
    ctx.closePath(); ctx.fillStyle = grad; ctx.fill();
  }

  // Lines: history before the game (dim), then the game (bright)
  ctx.lineJoin = "round"; ctx.lineCap = "round"; ctx.lineWidth = 2;
  const drawSeg = (sel, color) => {
    if (sel.length < 2) return;
    ctx.strokeStyle = color; ctx.beginPath();
    sel.forEach((p, k) => (k ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    ctx.stroke();
  };
  drawSeg(pts.filter((p) => p[2] <= cfg.s), "#6a6a6a");
  drawSeg(gamePts, priceC);

  // Trade markers
  const youC = css("--series-you"), badC = css("--bad");
  for (const t of g.trades) {
    if (t.i < xStart - 1) continue;
    const x = t.i === g.idx ? head[0] : X(t.i);
    const y = t.i === g.idx ? head[1] : Y(val(t.i));
    const s = 6;
    ctx.beginPath();
    if (t.type === "buy") { ctx.moveTo(x, y + 8); ctx.lineTo(x - s, y + 8 + s * 1.5); ctx.lineTo(x + s, y + 8 + s * 1.5); }
    else { ctx.moveTo(x, y - 8); ctx.lineTo(x - s, y - 8 - s * 1.5); ctx.lineTo(x + s, y - 8 - s * 1.5); }
    ctx.closePath();
    ctx.fillStyle = t.type === "buy" ? youC : t.type === "margin" ? css("--warn") : badC;
    ctx.strokeStyle = css("--surface-1"); ctx.lineWidth = 2;
    ctx.stroke(); ctx.fill();
  }

  // Head dot
  ctx.beginPath(); ctx.arc(head[0], head[1], 4.5, 0, Math.PI * 2);
  ctx.fillStyle = priceC; ctx.strokeStyle = css("--surface-1"); ctx.lineWidth = 2;
  ctx.stroke(); ctx.fill();
  ctx.restore();

  // Current value tag on the right axis
  ctx.fillStyle = css("--surface-2");
  const tagY = clamp(head[1], pad.t + 8, pad.t + ph - 8);
  ctx.fillRect(pad.l + pw + 3, tagY - 9, pad.r - 6, 18);
  ctx.fillStyle = css("--text-primary"); ctx.textAlign = "left"; ctx.textBaseline = "middle";
  ctx.font = "600 11px system-ui, sans-serif";
  ctx.fillText(fmtNum(headV), pad.l + pw + 8, tagY);

  // Hover crosshair
  const tip = $("price-tip");
  if (hover.price) {
    const i = Math.round(xStart + ((hover.price.x - pad.l) / pw) * (xEnd - xStart));
    if (i >= i0 && i <= g.idx && hover.price.x >= pad.l && hover.price.x <= pad.l + pw) {
      const x = X(i), y = Y(val(i));
      ctx.strokeStyle = "#5a5a5a"; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x + 0.5, pad.t); ctx.lineTo(x + 0.5, pad.t + ph); ctx.stroke();
      ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.fillStyle = priceC; ctx.fill();
      const rel = i - cfg.s;
      const when = reveal ? dateLabel(i) : rel >= 0 ? `Month ${rel + 1}` : `${-rel} months before start`;
      const trades = g.trades.filter((t) => t.i === i);
      tip.innerHTML = "";
      const hd = document.createElement("div"); hd.className = "t-head"; hd.textContent = when;
      const body = document.createElement("div"); body.textContent = "Index: " + fmtNum(val(i));
      tip.append(hd, body);
      for (const t of trades) {
        const d = document.createElement("div");
        d.textContent = (t.type === "buy" ? "▲ Bought " : t.type === "margin" ? "▼ Margin call sold " : "▼ Sold ") + fmtMoney(t.amt);
        tip.append(d);
      }
      placeTip(tip, x, y, W);
    } else tip.hidden = true;
  } else tip.hidden = true;
}



/* ---------- Main loop ---------- */

function frame(now) {
  drawPrice(now);
  requestAnimationFrame(frame);
}

/* ---------- Setup dialog ---------- */

function lastIndex() { return DATA.price.length - 1; }


function readSetup() {
  // Always a random start (dates hidden) with at least MIN_MONTHS_LEFT months of data ahead;
  // the game then runs until the player ends it or the data runs out.
  const lo = MIN_HISTORY, hi = lastIndex() - MIN_MONTHS_LEFT;
  const s = lo + Math.floor(Math.random() * (hi - lo + 1));
  return { s, n: lastIndex() - s + 1, crowdSeed: Math.floor(Math.random() * 2 ** 31) };
}


/* ---------- Wiring ---------- */


function bindCanvasHover(canvas, keyName) {
  const set = (e) => {
    const r = canvas.getBoundingClientRect();
    hover[keyName] = { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  canvas.addEventListener("pointermove", set);
  canvas.addEventListener("pointerdown", set);
  canvas.addEventListener("pointerleave", () => (hover[keyName] = null));
}

function wire() {
  const next = () => {
    if (!g || g.over || g.bankrupt) return;
    const { amt, stock, bp } = chosenAmount();
    flash("btn-next");
    decide(amountToX(amt, stock, bp));
  };
  $("invest-amt").oninput = updateTradePreview;
  $("invest-amt").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); next(); } });
  $("btn-next").onclick = next;
  $("btn-results").onclick = () => $("results").showModal();


  $("results").addEventListener("close", () => {
    const v = $("results").returnValue;
    if (v === "new") newGame(readSetup());
  });

  bindHover($("crowd-hist"), drawCrowd);
  window.addEventListener("resize", drawCrowd);
  bindCanvasHover($("price-chart"), "price");


}

async function init() {
  const res = await fetch("data/sp500.json");
  DATA = await res.json();
  [startYear, startMonth] = DATA.start.split("-").map(Number);
  startMonth -= 1;
  GAME_CTX = Sim.prepare(DATA);
  wire();
  newGame(readSetup());
  window.addEventListener("hashchange", route);
  route();
  requestAnimationFrame(frame);
}


/* ---------- Tabs: Play (#) and Strategy Lab (#lab) ---------- */

function route() {
  const lab = location.hash === "#lab";
  $("game").hidden = lab;
  $("lab").hidden = !lab;
  $("tab-play").classList.toggle("active", !lab);
  $("tab-lab").classList.toggle("active", lab);
  if (lab) Lab.show();
  else { view.yMin = null; drawCrowd(); }
}

init().catch((err) => {
  document.body.insertAdjacentHTML("afterbegin",
    `<p style="padding:20px;color:#eb6263">Could not load market data: ${String(err).replace(/</g, "&lt;")}</p>`);
});
