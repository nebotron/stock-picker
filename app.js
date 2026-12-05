"use strict";

/* ---------- Constants & helpers ---------- */

const WINDOW_MONTHS = 180;          // price chart shows a trailing 15-year window
const MIN_HISTORY = 60;             // random games start with ≥5 years of visible history
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

function fmtMoney(v) {
  const sign = v < 0 ? "-" : "";
  v = Math.abs(v);
  if (v >= 10000) return sign + "$" + Math.round(v).toLocaleString("en-US");
  return sign + "$" + v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function fmtPct(v, digits = 1) {
  return (v >= 0 ? "+" : "") + (v * 100).toFixed(digits) + "%";
}
function fmtNum(v) {
  if (v >= 1000) return Math.round(v).toLocaleString("en-US");
  if (v >= 100) return v.toFixed(1);
  return v.toFixed(2);
}

/* ---------- State ---------- */

let DATA = null;       // { start: "1871-01", price: [], dividend: [] }
let startYear = 1871, startMonth = 0;
let cfg = null;        // game configuration
let g = null;          // live game state
let running = false;
let lastTick = 0;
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
  reveal = !cfg.blind;
  const s = cfg.s;
  g = {
    idx: s,
    cash: 0, shares: 0,      // player
    bmShares: 0,             // benchmark: invests every $1 immediately
    saveCash: 0,             // baseline: never invests
    contributed: 0,
    hist: [],
    trades: [],
    investedFracSum: 0,
    over: false,
    auto: $("opt-auto").checked,
  };
  view.yMin = view.yMax = view.pfMax = null;
  deposit();
  running = !cfg.stepMode;
  lastTick = performance.now() + (cfg.stepMode ? 0 : 700); // brief pause before the first tick
  $("price-title").textContent = cfg.blind ? "Mystery index (start = 100)" : "S&P 500";
  updateUI();
}

const price = (i) => DATA.price[i];
// Annual cash rate for month i: the historical risk-free rate, or a fixed rate from setup.
const annualRate = (i) => (cfg.apy === "hist" ? DATA.rate[i] / 100 : cfg.apy);
const monthlyRate = (i) => Math.pow(1 + annualRate(i), 1 / 12);

function deposit() {
  const p = price(g.idx);
  g.cash += 1;
  g.saveCash += 1;
  g.contributed += 1;
  g.bmShares += 1 / p;
  if (g.auto && g.cash > 0) buy(g.cash, true);
  record();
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
}

function buy(amount, silent) {
  if (!g || g.over) return;
  amount = Math.min(amount, g.cash);
  if (amount < 0.005) return;
  g.cash -= amount;
  g.shares += amount / price(g.idx);
  if (!silent) g.trades.push({ i: g.idx, type: "buy", amt: amount });
  record();
  updateUI();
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
  if (cfg.div) {
    const f = 1 + DATA.dividend[i] / 12 / price(i);   // dividends reinvested at this month's price
    g.shares *= f;
    g.bmShares *= f;
  }
  const r = monthlyRate(i - 1);       // cash earns last month's rate over the month
  g.cash *= r;
  g.saveCash *= r;
  deposit();
  lastTick = performance.now();
  updateUI();
  if (g.idx >= last) setTimeout(finish, Math.min(+$("opt-speed").value, 400) + 250);
}

function finish() {
  if (g.over) return;
  g.over = true;
  running = false;
  reveal = true;
  if (cfg.blind) $("price-title").textContent = "Revealed: S&P 500 (start = 100)";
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
  else setVal("s-date", `Year ${Math.floor(k / 12) + 1} · Mo ${(k % 12) + 1}`);
  setVal("s-progress", `Month ${k + 1} of ${cfg.n}`);

  setVal("s-cash", fmtMoney(g.cash));
  const ar = annualRate(g.idx);
  setVal("s-apy", `earning ${(ar * 100).toFixed(cfg.apy === "hist" ? 2 : 0)}% / yr` + (cfg.apy === "hist" ? " (T-bill)" : ""));
  setVal("s-invested", fmtMoney(g.shares * p));
  const pct = h.you > 0 ? (g.shares * p) / h.you : 0;
  setVal("s-shares", `${(pct * 100).toFixed(0)}% of your money`);

  setVal("s-you", fmtMoney(h.you));
  setVal("s-you-ret", `${fmtPct(h.you / h.contrib - 1)} on contributions`, h.you >= h.contrib ? "up" : "down");
  setVal("s-mkt", fmtMoney(h.mkt));
  setVal("s-mkt-ret", `${fmtPct(h.mkt / h.contrib - 1)} on contributions`, h.mkt >= h.contrib ? "up" : "down");

  const d = h.you - h.mkt;
  setVal("s-diff", (d >= 0 ? "+" : "") + fmtMoney(d), d >= 0 ? "up" : "down");
  setVal("s-contrib", h.mkt > 0 ? `${fmtPct(h.you / h.mkt - 1)} · ${fmtMoney(h.contrib)} put in` : "—");

  $("btn-buy-all").disabled = g.over || g.cash < 0.005;
  $("btn-buy-half").disabled = g.over || g.cash < 0.01;
  $("btn-sell-all").disabled = g.over || g.shares * p < 0.005;
  $("btn-sell-half").disabled = g.over || g.shares * p < 0.01;
  $("btn-step").disabled = g.over;
  $("btn-play").hidden = cfg.stepMode && !g.over;
  $("btn-play").textContent = "";
  $("btn-play").append(g.over ? "Results" : running ? "Pause" : "Play");
  if (!g.over) { const kb = document.createElement("kbd"); kb.textContent = "Space"; $("btn-play").append(kb); }
}

function flash(id) {
  const el = $(id);
  el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash");
}

/* ---------- Results ---------- */

function showResults() {
  const h = g.hist[g.hist.length - 1];
  const d = h.you - h.mkt;
  const rel = h.you / h.mkt - 1;
  let headline;
  if (Math.abs(rel) < 0.005) headline = "Dead heat with the market";
  else if (d > 0) headline = `You beat the market by ${fmtMoney(d)} 🎉`;
  else headline = `The market beat you by ${fmtMoney(-d)}`;
  $("r-headline").textContent = headline;
  $("r-period").textContent =
    `${dateLabel(cfg.s)} – ${dateLabel(cfg.s + cfg.n - 1)} · ${cfg.n / 12} years · ` +
    `index went from ${fmtNum(price(cfg.s))} to ${fmtNum(price(cfg.s + cfg.n - 1))}` +
    (cfg.div ? " (plus dividends)" : "");

  const rows = [
    ["You", h.you, "key-you"],
    ["Market (invest every $1)", h.mkt, "key-mkt"],
    ["Savings only", h.save, "key-save"],
    ["Cash contributed", h.contrib, "key-contrib"],
  ];
  const tb = $("r-table");
  tb.innerHTML = "";
  for (const [name, v, key] of rows) {
    const tr = document.createElement("tr");
    const a = document.createElement("td");
    const i = document.createElement("i"); i.className = "key " + key;
    a.append(i, name);
    const b = document.createElement("td");
    b.textContent = fmtMoney(v) + "  (" + fmtPct(v / h.contrib - 1, 0) + ")";
    tr.append(a, b);
    tb.append(tr);
  }
  const avgInv = g.investedFracSum / cfg.n;
  const buys = g.trades.filter((t) => t.type === "buy").length;
  const sells = g.trades.filter((t) => t.type === "sell").length;
  $("r-note").textContent =
    `On average ${(avgInv * 100).toFixed(0)}% of your money was invested. ` +
    `You made ${buys} buy${buys === 1 ? "" : "s"} and ${sells} sale${sells === 1 ? "" : "s"}` +
    (g.auto ? " (plus auto-invested dollars)." : ".") +
    ` Relative to the market you finished ${fmtPct(rel)}.`;
  $("results").showModal();
}

/* ---------- Charts ---------- */

function setupCanvas(canvas) {
  const r = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(r.width * dpr)), hh = Math.max(1, Math.round(r.height * dpr));
  if (canvas.width !== w || canvas.height !== hh) { canvas.width = w; canvas.height = hh; }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, r.width, r.height);
  return { ctx, W: r.width, H: r.height };
}

function niceTicks(min, max, count) {
  const span = max - min || 1;
  const step0 = span / count;
  const mag = Math.pow(10, Math.floor(Math.log10(step0)));
  const norm = step0 / mag;
  const step = (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * mag;
  const out = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) out.push(v);
  return out;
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
  const dur = Math.min(+$("opt-speed").value, 420);
  return ease(clamp((now - lastTick) / dur, 0, 1));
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
  const norm = cfg.blind ? 100 / price(cfg.s) : 1;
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

  // X labels: every N years on January
  ctx.textAlign = "center"; ctx.textBaseline = "top";
  const yearStep = 2;
  for (let i = Math.ceil(xStart); i <= g.idx; i++) {
    const rel = i - cfg.s;
    let label = null;
    if (reveal) {
      if (monthOf(i) === 0 && yearOf(i) % yearStep === 0) label = String(yearOf(i));
    } else if (rel % 12 === 0 && (rel / 12) % yearStep === 0) {
      label = rel >= 0 ? `Yr ${rel / 12 + 1}` : `${rel / 12}y`;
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
    ctx.fillStyle = t.type === "buy" ? youC : badC;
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
      const when = reveal ? dateLabel(i) : rel >= 0 ? `Year ${Math.floor(rel / 12) + 1}, month ${(rel % 12) + 1}` : `${-rel} months before start`;
      const trades = g.trades.filter((t) => t.i === i);
      tip.innerHTML = "";
      const hd = document.createElement("div"); hd.className = "t-head"; hd.textContent = when;
      const body = document.createElement("div"); body.textContent = "Index: " + fmtNum(val(i));
      tip.append(hd, body);
      for (const t of trades) {
        const d = document.createElement("div");
        d.textContent = (t.type === "buy" ? "▲ Bought " : "▼ Sold ") + fmtMoney(t.amt);
        tip.append(d);
      }
      placeTip(tip, x, y, W);
    } else tip.hidden = true;
  } else tip.hidden = true;
}

function placeTip(tip, x, y, W) {
  tip.hidden = false;
  const tw = tip.offsetWidth;
  let left = x + 14;
  if (left + tw > W - 4) left = x - tw - 14;
  tip.style.left = left + "px";
  tip.style.top = Math.max(0, y - 40) + "px";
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
  // x labels per year (every few years)
  ctx.textAlign = "center"; ctx.textBaseline = "top";
  const yrs = n / 12;
  const maxLabels = Math.max(2, Math.floor(pw / 46));
  const step = [1, 2, 5, 10, 20].find((st) => yrs / st <= maxLabels) || 20;
  for (let y = 0; y < yrs; y += step) {
    const j = y * 12;
    const label = reveal ? String(yearOf(cfg.s + j)) : `Yr ${y + 1}`;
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
      hd.textContent = reveal ? dateLabel(cfg.s + j) : `Year ${Math.floor(j / 12) + 1}, month ${(j % 12) + 1}`;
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
  if (g && running && !g.over && !cfg.stepMode && now - lastTick >= +$("opt-speed").value) advance();
  drawPrice(now);
  drawPortfolio(now);
  requestAnimationFrame(frame);
}

/* ---------- Setup dialog ---------- */

function lastIndex() { return DATA.price.length - 1; }

function fillYearSelect() {
  const n = +$("opt-years").value * 12;
  const sel = $("opt-year");
  const prev = +sel.value || 1990;
  sel.innerHTML = "";
  const firstYear = yearOf(12);              // keep at least a year of history visible
  const lastStart = lastIndex() - n + 1;
  for (let y = firstYear; ; y++) {
    const idx = (y - startYear) * 12 - startMonth;
    if (idx > lastStart) break;
    const o = document.createElement("option");
    o.value = y; o.textContent = y;
    sel.append(o);
  }
  const opts = [...sel.options].map((o) => +o.value);
  sel.value = String(opts.includes(prev) ? prev : opts[opts.length - 1]);
}

function readSetup() {
  const years = +$("opt-years").value;
  const n = years * 12;
  const era = document.querySelector('input[name="era"]:checked').value;
  let s;
  if (era === "pick") {
    s = (+$("opt-year").value - startYear) * 12 - startMonth;
  } else {
    const lo = MIN_HISTORY, hi = lastIndex() - n + 1;
    s = lo + Math.floor(Math.random() * (hi - lo + 1));
  }
  return {
    s, n,
    blind: era === "random",
    apy: $("opt-apy").value === "hist" ? "hist" : +$("opt-apy").value,
    div: $("opt-div").checked,
    stepMode: $("opt-stepmode").checked,
  };
}

function openSetup() {
  running = false;
  $("setup").showModal();
}

/* ---------- Wiring ---------- */

function togglePlay() {
  if (!g) return;
  if (g.over) { $("results").showModal(); return; }
  if (cfg.stepMode) { advance(); return; }
  running = !running;
  if (running) lastTick = performance.now() - +$("opt-speed").value * 0.5;
  updateUI();
}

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
  $("btn-buy-all").onclick = () => { buy(g.cash); flash("btn-buy-all"); };
  $("btn-buy-half").onclick = () => buy(g.cash / 2);
  $("btn-sell-half").onclick = () => sell(0.5);
  $("btn-sell-all").onclick = () => { sell(1); flash("btn-sell-all"); };
  $("btn-play").onclick = togglePlay;
  $("btn-step").onclick = () => advance();
  $("opt-auto").onchange = (e) => {
    if (!g) return;
    g.auto = e.target.checked;
    if (g.auto && g.cash > 0) buy(g.cash);
  };
  $("opt-years").onchange = fillYearSelect;
  $("opt-year").onfocus = () => (document.querySelector('input[name="era"][value="pick"]').checked = true);
  $("opt-year").onchange = () => (document.querySelector('input[name="era"][value="pick"]').checked = true);

  $("setup-form").addEventListener("submit", () => newGame(readSetup()));
  $("setup").addEventListener("cancel", (e) => { if (!g) e.preventDefault(); });

  $("results").addEventListener("close", () => {
    const v = $("results").returnValue;
    if (v === "replay") newGame({ ...cfg });
    else if (v === "new") openSetup();
  });

  bindCanvasHover($("price-chart"), "price");
  bindCanvasHover($("pf-chart"), "pf");

  document.addEventListener("keydown", (e) => {
    if (document.querySelector("dialog[open]")) return;
    if (e.target.tagName === "SELECT" || e.ctrlKey || e.metaKey || e.altKey) return;
    if (!g) return;
    const k = e.key.toLowerCase();
    if (k === "b") { buy(g.cash); flash("btn-buy-all"); }
    else if (k === "s") { sell(1); flash("btn-sell-all"); }
    else if (k === "a") { $("opt-auto").click(); }
    else if (k === "n" || k === "arrowright") { advance(); }
    else if (k === " ") { e.preventDefault(); if (document.activeElement) document.activeElement.blur(); togglePlay(); }
    else return;
  });
}

async function init() {
  const res = await fetch("data/sp500.json");
  DATA = await res.json();
  [startYear, startMonth] = DATA.start.split("-").map(Number);
  startMonth -= 1;
  fillYearSelect();
  wire();
  requestAnimationFrame(frame);
  openSetup();
}

init().catch((err) => {
  document.body.insertAdjacentHTML("afterbegin",
    `<p style="padding:20px;color:#eb6263">Could not load market data: ${String(err).replace(/</g, "&lt;")}</p>`);
});
