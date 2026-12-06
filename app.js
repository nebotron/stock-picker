"use strict";

/* ---------- Constants & helpers ---------- */

const WINDOW_MONTHS = 180;          // price chart shows a trailing 15-year window
const MIN_HISTORY = 60;             // random games start with ≥5 years of visible history
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/* ---------- State ---------- */

let DATA = null;       // { start: "1871-01", price: [], dividend: [] }
let startYear = 1871, startMonth = 0;
let cfg = null;        // game configuration
let g = null;          // live game state
let lastTick = 0;      // time of the last month change (for the scroll animation)
const ANIM_MS = 380;
let reveal = false;    // show real dates (after game ends or if not blind)
const view = { yMin: null, yMax: null, pfMax: null };
const hover = { price: null, pf: null };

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
    bmShares: 0,             // benchmark: invests every $1 immediately
    saveCash: 0,             // baseline: never invests
    contributed: 0,
    hist: [],
    trades: [],
    investedFracSum: 0,
    over: false,
    decisions: [],           // one per month: { m, x, amt } (amt: + bought / - sold, dollars)
  };
  view.yMin = view.yMax = view.pfMax = null;
  History.start(cfg);
  deposit();
  lastTick = performance.now();
  $("trade-x").value = 0;
  $("price-title").textContent = "Mystery index (start = 100)";
  updateUI();
}

const price = (i) => DATA.price[i];
// Cash always earns the historical risk-free rate; loans cost that rate + Sim.LOAN_SPREAD.
const annualRate = (i) => DATA.rate[i] / 100;
const loanRate = (i) => annualRate(i) + Sim.LOAN_SPREAD;
const monthlyRate = (i) => Math.pow(1 + annualRate(i), 1 / 12);
const monthlyLoanRate = (i) => Math.pow(1 + loanRate(i), 1 / 12);

const fmtMonthly = (factor) => ((factor - 1) * 100).toFixed(3) + "%";

const equity = () => g.cash + g.shares * price(g.idx);
const leverage = () => { const e = equity(); return e > 0 ? (g.shares * price(g.idx)) / e : 0; };
/** Most stock you can buy right now: all cash plus borrowing up to MAX_LEVERAGE x net worth. */
const buyingPower = () => Math.max(0, Sim.MAX_LEVERAGE * equity() - g.shares * price(g.idx));

/** Trade x in [-1, 1]: +1 buys the full buying power, -1 sells all stock, in between scales. */
function tradeAmount(x) {
  return x >= 0 ? x * buyingPower() : x * g.shares * price(g.idx);
}

function deposit() {
  const p = price(g.idx);
  g.cash += 1;
  g.saveCash += 1;
  g.contributed += 1;
  g.bmShares += 1 / p;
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
  const last = cfg.s + cfg.n - 1;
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
  else {                              // a loan accrues interest at the risk-free rate + spread
    const before = g.cash;
    g.cash *= monthlyLoanRate(i - 1);
    g.interestPaid += before - g.cash;
  }
  g.saveCash *= r;
  marginCheck();                      // the market moved: enforce the leverage cap first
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
  $("price-title").textContent = "Revealed: S&P 500 (start = 100)";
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

  if (reveal) setVal("s-date", dateLabel(g.idx));
  else setVal("s-date", `Month ${k + 1}`);
  setVal("s-progress", reveal ? `Month ${k + 1} of ${cfg.n}` : `of ${cfg.n} months`);

  const loan = g.cash < -0.005;
  $("s-cash-label").textContent = loan ? "Loan" : "Cash";
  setVal("s-cash", loan ? fmtMoney(-g.cash) : fmtMoney(Math.max(0, g.cash)), loan ? "down" : null);
  const cashM = fmtMonthly(monthlyRate(g.idx)), loanM = fmtMonthly(monthlyLoanRate(g.idx));
  setVal("s-apy", loan ? `costs ${loanM} / month` : `earns ${cashM} / month`);
  setVal("s-rates", `Cash earns ${cashM} a month · loans cost ${loanM} a month`);
  setVal("s-invested", fmtMoney(g.shares * p));
  setVal("s-shares", `${leverage().toFixed(2)}x leverage · can buy ${fmtMoney(g.over ? 0 : buyingPower())}`);

  setVal("s-you", fmtMoney(h.you));
  setVal("s-you-ret", `${fmtPct(h.you / h.contrib - 1)} on contributions`, h.you >= h.contrib ? "up" : "down");
  setVal("s-mkt", fmtMoney(h.mkt));
  setVal("s-mkt-ret", `${fmtPct(h.mkt / h.contrib - 1)} on contributions`, h.mkt >= h.contrib ? "up" : "down");

  const d = h.you - h.mkt;
  setVal("s-diff", (d >= 0 ? "+" : "") + fmtMoney(d), d >= 0 ? "up" : "down");
  setVal("s-contrib", h.mkt > 0 ? `${fmtPct(h.you / h.mkt - 1)} · ${fmtMoney(h.contrib)} put in` : "—");

  const canBuy = !g.over && buyingPower() >= 0.005, canSell = !g.over && g.shares * p >= 0.005;
  for (const b of document.querySelectorAll("[data-x]")) {
    const x = +b.dataset.x;
    b.disabled = g.over || g.bankrupt;
    b.classList.toggle("noop", x > 0 ? !canBuy : x < 0 ? !canSell : false);
  }
  updateTradePreview();
  $("btn-results").hidden = !g.over;
}

function updateTradePreview() {
  if (!g) return;
  const x = +$("trade-x").value;
  $("trade-x-val").textContent = (x > 0 ? "+" : x < 0 ? "−" : "") + Math.abs(x).toFixed(2);
  const amt = tradeAmount(x);
  let text;
  if (Math.abs(amt) < 0.005) text = x > 0 ? "Nothing to buy (at the leverage limit)" : x < 0 ? "No stock to sell" : "Hold";
  else if (amt > 0) {
    const borrow = Math.max(0, amt - Math.max(0, g.cash));
    text = `Buy ${fmtMoney(amt)}` + (borrow >= 0.005 ? ` (borrow ${fmtMoney(borrow)})` : "");
  } else text = `Sell ${fmtMoney(-amt)}` + (g.cash < 0 ? " (repays loan first)" : "");
  $("trade-preview").textContent = text;
  $("btn-trade").disabled = g.over;
}

function flash(id) {
  const el = $(id);
  el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash");
}

/* ---------- Results ---------- */

const GRADE_WORDS = { "A+": "Outstanding", A: "Excellent", B: "Good", C: "Average", D: "Below average", F: "Poor" };
const RANDOM_RUNS = 2000;
let rating = null;   // data for the results histogram (redrawn on hover)

function showResults() {
  const h = g.hist[g.hist.length - 1];
  const d = h.you - h.mkt;
  const rel = h.you / h.mkt - 1;
  let headline;
  if (g.bankrupt) headline = `Wiped out by a margin call in month ${g.idx - cfg.s + 1}`;
  else if (Math.abs(rel) < 0.005) headline = "Dead heat with the market";
  else if (d > 0) headline = `You beat the market by ${fmtMoney(d)} 🎉`;
  else headline = `The market beat you by ${fmtMoney(-d)}`;
  $("r-headline").textContent = headline;
  $("r-period").textContent =
    `${dateLabel(cfg.s)} – ${dateLabel(cfg.s + cfg.n - 1)} · ${cfg.n} months · ` +
    `index went from ${fmtNum(price(cfg.s))} to ${fmtNum(price(cfg.s + cfg.n - 1))} (plus dividends)`;

  // Rate the game against random players on the same period and settings.
  const ctx = Sim.prepare(DATA);
  const rand = Sim.randomFinals(ctx, cfg.s, cfg.n, RANDOM_RUNS, 12345 + cfg.s);
  const dip = Sim.runStrategy(ctx, cfg.s, cfg.n, "dip", 90);
  const lev = Sim.runStrategy(ctx, cfg.s, cfg.n, "lever", Sim.MAX_LEVERAGE);
  const pct = (v) => Sim.percentile(rand, v);
  const youPct = pct(h.you);
  const gr = Sim.grade(youPct);
  $("r-grade").textContent = gr;
  $("r-grade").dataset.grade = gr[0];
  $("r-grade-word").textContent = GRADE_WORDS[gr];
  $("r-grade-text").textContent =
    `You did better than ${Math.round(youPct)}% of ${RANDOM_RUNS.toLocaleString()} random players on this same period. ` +
    `Buying every month would have ranked ${ordinal(pct(h.mkt))}; buying the dip (below 90% of the record high) ${ordinal(pct(dip))}.`;

  const randMed = Sim.quantile(rand, 0.5);

  // Save the finished session, with a replay of the decisions as a consistency check.
  const replay = Sim.playGame(ctx, cfg.s, cfg.n, g.decisions.map((d) => d.x));
  History.finish({
    netWorth: h.you, market: h.mkt, savings: h.save, contributed: h.contrib,
    buyTheDip90: dip, leveraged15: lev, randomMedian: randMed,
    percentile: youPct, grade: gr, bankrupt: g.bankrupt, monthsPlayed: g.idx - cfg.s + 1,
    peakLeverage: g.peakLev, loanInterestPaid: g.interestPaid, marginCalls: g.trades.filter((t) => t.type === "margin").length,
    replayMatches: Math.abs(replay.final - h.you) < 1e-6 * Math.max(1, Math.abs(h.you)),
  });
  const rows = [
    ["You", h.you, css("--series-you")],
    ["Market (buy every month)", h.mkt, css("--series-mkt")],
    ["Buy the dip (below 90% of record)", dip, css("--series-dip")],
    [`Buy every month at ${Sim.MAX_LEVERAGE}x leverage`, lev, css("--series-lev")],
    ["Savings only", h.save, css("--series-save")],
    ["Typical random player", randMed, css("--random")],
  ];
  const tb = $("r-table");
  tb.innerHTML = "";
  const head = el("tr");
  for (const t of ["", "Final value", "vs. market", "Percentile"]) head.append(el("th", null, t));
  tb.append(head);
  for (const [name, v, color] of rows) {
    const tr = el("tr");
    const a = el("td");
    const k = el("i", "key"); k.style.background = color;
    a.append(k, name);
    const r = v / h.mkt - 1;
    tr.append(a, el("td", null, fmtMoney(v)), el("td", Math.abs(r) < 5e-4 ? null : r > 0 ? "up" : "down", Math.abs(r) < 5e-4 ? "—" : fmtPct(r)),
      el("td", null, name.startsWith("Typical") ? "50th" : ordinal(pct(v))));
    tb.append(tr);
  }
  const foot = el("tr", "muted-row");
  foot.append(el("td", null, "Cash you put in"), el("td", null, fmtMoney(h.contrib)), el("td"), el("td"));
  tb.append(foot);

  const avgInv = g.investedFracSum / cfg.n;
  const buys = g.trades.filter((t) => t.type === "buy").length;
  const sells = g.trades.filter((t) => t.type === "sell").length;
  $("r-note").textContent =
    `On average your stock was ${(avgInv * 100).toFixed(0)}% of your net worth. ` +
    `You made ${buys} buy${buys === 1 ? "" : "s"} and ${sells} sale${sells === 1 ? "" : "s"}` +
    "." +
    ` Peak leverage ${g.peakLev.toFixed(2)}x; loan interest paid ${fmtMoney(g.interestPaid)}` +
    (g.trades.some((t) => t.type === "margin") ? `; ${g.trades.filter((t) => t.type === "margin").length} margin call(s).` : ".") +
    ` Each random player picks its own chance p (0–100%) of investing all savings in a given month.`;

  // Histogram of random players' results relative to the market.
  const relR = Array.from(rand, (v) => v / h.mkt - 1);
  const q01 = Sim.quantile(rand, 0.01) / h.mkt - 1;
  const top = relR[relR.length - 1];
  const marks = [rel, dip / h.mkt - 1, 0];
  let lo = Math.min(q01, ...marks), hi = Math.max(top, ...marks);
  const span0 = Math.max(top - q01, 0.01);
  lo = Math.max(lo, q01 - span0 * 0.6); hi = Math.min(hi, top + span0 * 0.6);
  const pad = (hi - lo) * 0.04; lo -= pad; hi += pad;
  const bins = 32, edges = [], counts = new Array(bins).fill(0);
  for (let k = 0; k <= bins; k++) edges.push(lo + ((hi - lo) * k) / bins);
  for (const v of relR) counts[clamp(Math.floor(((v - lo) / (hi - lo)) * bins), 0, bins - 1)]++;
  rating = {
    edges, counts,
    markers: [
      { x: 0, label: "Market", color: css("--series-mkt") },
      { x: dip / h.mkt - 1, label: "Buy the dip", color: css("--series-dip") },
      { x: lev / h.mkt - 1, label: `${Sim.MAX_LEVERAGE}x`, color: css("--series-lev") },
      { x: rel, label: "You", color: css("--series-you") },
    ],
  };
  $("results").showModal();
  drawRating();
}

function drawRating() {
  if (!rating || !$("results").open) return;
  const digits = rating.edges[rating.edges.length - 1] - rating.edges[0] < 0.1 ? 1 : 0;
  Charts.histogram($("r-hist"), $("r-hist-tip"), {
    ...rating,
    color: css("--random"),
    xFmt: (v) => fmtPct(v, digits),
    tipHead: (k) => `${fmtPct(rating.edges[k], 1)} to ${fmtPct(rating.edges[k + 1], 1)} vs. market`,
    tipRows: (k, f) => [[css("--random"), `${(f * 100).toFixed(1)}% of random players (${rating.counts[k]})`]],
  });
}

/* ---------- Charts ---------- */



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
  const logOn = $("opt-log").checked;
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


function drawPortfolio(now) {
  const { ctx, W, H } = setupCanvas($("pf-chart"));
  if (!g) return;
  const pad = { l: 8, r: 64, t: 10, b: 22 };
  const pw = W - pad.l - pad.r, ph = H - pad.t - pad.b;
  const n = cfg.n;
  const k = g.idx - cfg.s;
  const f = k > 0 ? animFrac(now) : 1;

  let maxV = 1;
  for (const h of g.hist) maxV = Math.max(maxV, h.you, h.mkt, h.save, h.contrib);
  if (view.pfMax === null) view.pfMax = maxV * 1.1;
  view.pfMax += (maxV * 1.12 - view.pfMax) * 0.12;
  if (view.pfMax < maxV) view.pfMax = maxV * 1.02;

  const X = (j) => pad.l + (j / Math.max(1, n - 1)) * pw;
  const Y = (v) => pad.t + (1 - v / view.pfMax) * ph;

  const gridC = css("--grid"), txt2 = css("--text-secondary");
  ctx.font = "11px system-ui, sans-serif"; ctx.lineWidth = 1;
  ctx.textAlign = "left"; ctx.textBaseline = "middle";
  for (const t of niceTicks(0, view.pfMax, 4)) {
    const y = Y(t);
    ctx.strokeStyle = t === 0 ? "#444" : gridC;
    ctx.beginPath(); ctx.moveTo(pad.l, y + 0.5); ctx.lineTo(pad.l + pw, y + 0.5); ctx.stroke();
    ctx.fillStyle = txt2; ctx.fillText(fmtMoney(t).replace(".00", ""), pad.l + pw + 8, y);
  }
  // x labels: month numbers (calendar years once revealed)
  ctx.textAlign = "center"; ctx.textBaseline = "top";
  const maxLabels = Math.max(2, Math.floor(pw / 52));
  const step = [12, 24, 60, 120, 240].find((st) => n / st <= maxLabels) || 240;
  for (let j = 0; j < n; j += step) {
    const label = reveal ? String(yearOf(cfg.s + j)) : `Mo ${j + 1}`;
    ctx.fillStyle = txt2; ctx.fillText(label, Math.max(X(j), pad.l + 14), pad.t + ph + 6);
  }

  const series = [
    { key: "contrib", color: txt2, dash: [4, 4], name: "Put in" },
    { key: "save", color: css("--series-save"), name: "Savings" },
    { key: "mkt", color: css("--series-mkt"), name: "Market" },
    { key: "you", color: css("--series-you"), name: "You" },
  ];
  const ends = [];
  ctx.lineJoin = "round"; ctx.lineCap = "round";
  for (const s of series) {
    ctx.strokeStyle = s.color; ctx.lineWidth = 2; ctx.setLineDash(s.dash || []);
    ctx.beginPath();
    let ex = 0, ey = 0;
    for (let j = 0; j <= k; j++) {
      let x = X(j), v = g.hist[j][s.key];
      if (j === k && k > 0) {           // animate the newest segment
        const pv = g.hist[j - 1][s.key];
        x = X(j - 1 + f); v = pv + (v - pv) * f;
      }
      const y = Y(v);
      j ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      ex = x; ey = y;
    }
    ctx.stroke(); ctx.setLineDash([]);
    ends.push({ x: ex, y: ey, s });
  }
  // End dots (with surface ring) for the three money series
  for (const e of ends.slice(1)) {
    ctx.beginPath(); ctx.arc(e.x, e.y, 4, 0, Math.PI * 2);
    ctx.fillStyle = e.s.color; ctx.strokeStyle = css("--surface-1"); ctx.lineWidth = 2;
    ctx.stroke(); ctx.fill();
  }
  // Direct labels next to the line ends, nudged apart to avoid overlaps
  const labs = ends.map((e) => ({ ...e, ly: e.y })).sort((a, b) => a.ly - b.ly);
  for (let it = 0; it < 4; it++) {
    for (let a = 1; a < labs.length; a++) {
      if (labs[a].ly - labs[a - 1].ly < 13) labs[a].ly = labs[a - 1].ly + 13;
    }
  }
  ctx.font = "11px system-ui, sans-serif"; ctx.textBaseline = "middle";
  for (const l of labs) {
    const textX = l.x + 9;
    const tw = ctx.measureText(l.s.name).width;
    const room = pad.l + pw - textX;
    if (room < tw + 4) continue; // no room near the right edge; legend + tooltip cover it
    ctx.fillStyle = css("--text-primary"); ctx.textAlign = "left";
    ctx.fillText(l.s.name, textX, clamp(l.ly, pad.t + 6, pad.t + ph - 6));
  }

  // Hover
  const tip = $("pf-tip");
  if (hover.pf && hover.pf.x >= pad.l && hover.pf.x <= pad.l + pw) {
    const j = Math.round(((hover.pf.x - pad.l) / pw) * (n - 1));
    if (j >= 0 && j <= k) {
      const x = X(j), h = g.hist[j];
      ctx.strokeStyle = "#5a5a5a"; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x + 0.5, pad.t); ctx.lineTo(x + 0.5, pad.t + ph); ctx.stroke();
      tip.innerHTML = "";
      const hd = document.createElement("div"); hd.className = "t-head";
      hd.textContent = reveal ? dateLabel(cfg.s + j) : `Month ${j + 1}`;
      tip.append(hd);
      for (const s of series.slice().reverse()) {
        const d = document.createElement("div");
        const key = document.createElement("i");
        key.className = "key key-" + (s.key === "contrib" ? "contrib" : s.key === "save" ? "save" : s.key === "mkt" ? "mkt" : "you");
        d.append(key, `${s.name}: ${fmtMoney(h[s.key])}`);
        tip.append(d);
      }
      placeTip(tip, x, Y(h.you), W);
    } else tip.hidden = true;
  } else tip.hidden = true;
}

/* ---------- Main loop ---------- */

function frame(now) {
  drawPrice(now);
  drawPortfolio(now);
  requestAnimationFrame(frame);
}

/* ---------- Setup dialog ---------- */

function lastIndex() { return DATA.price.length - 1; }


function readSetup() {
  // Always a random start with dates hidden: the player never picks the period.
  const n = +$("opt-years").value * 12;
  const lo = MIN_HISTORY, hi = lastIndex() - n + 1;
  const s = lo + Math.floor(Math.random() * (hi - lo + 1));
  return { s, n };
}

function openSetup() {
  $("setup").showModal();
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
  for (const b of document.querySelectorAll("[data-x]")) {
    b.onclick = () => { flash(b.id); decide(+b.dataset.x); };
  }
  $("trade-x").oninput = updateTradePreview;
  $("btn-trade").onclick = () => { flash("btn-trade"); decide(+$("trade-x").value); };
  $("btn-results").onclick = () => $("results").showModal();

  $("setup-form").addEventListener("submit", () => newGame(readSetup()));
  $("setup").addEventListener("cancel", (e) => { if (!g) e.preventDefault(); });

  $("results").addEventListener("close", () => {
    const v = $("results").returnValue;
    if (v === "new") openSetup();
    else if (v === "lab") location.hash = "#lab";
  });

  bindHover($("r-hist"), drawRating);
  window.addEventListener("resize", drawRating);
  bindCanvasHover($("price-chart"), "price");
  bindCanvasHover($("pf-chart"), "pf");

  document.addEventListener("keydown", (e) => {
    if (document.querySelector("dialog[open]")) return;
    if (e.target.tagName === "SELECT" || e.ctrlKey || e.metaKey || e.altKey) return;
    if (!g) return;
    const k = e.key.toLowerCase();
    if (e.target === $("trade-x") && (k === "arrowleft" || k === "arrowright")) return;  // native slider keys
    if (k === "b") $("btn-q-buy").click();
    else if (k === "s") $("btn-q-sell").click();
    else if (k === "h" || k === "0") $("btn-q-hold").click();
    else if (k === "enter") { e.preventDefault(); $("btn-trade").click(); }
    else if (k === "arrowleft" || k === "arrowright") {
      const sl = $("trade-x");
      sl.value = clamp(+sl.value + (k === "arrowright" ? 0.05 : -0.05), -1, 1).toFixed(2);
      updateTradePreview();
    } else return;
  });
}

async function init() {
  const res = await fetch("data/sp500.json");
  DATA = await res.json();
  [startYear, startMonth] = DATA.start.split("-").map(Number);
  startMonth -= 1;
  wire();
  Lab.init();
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
  if (lab) {
    for (const d of document.querySelectorAll("dialog[open]")) d.close("nav");
    Lab.show();
  } else if (!g && !$("setup").open) {
    openSetup();
  }
}

init().catch((err) => {
  document.body.insertAdjacentHTML("afterbegin",
    `<p style="padding:20px;color:#eb6263">Could not load market data: ${String(err).replace(/</g, "&lt;")}</p>`);
});
