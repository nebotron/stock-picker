"use strict";
/* Shared DOM helpers, number formatting and small canvas chart components. */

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
function ordinal(n) {
  n = Math.round(n);
  const s = ["th", "st", "nd", "rd"], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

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
  for (let v = Math.ceil(min / step - 1e-9) * step; v <= max + 1e-9; v += step) out.push(Math.abs(v) < 1e-12 ? 0 : v);
  return out;
}

function placeTip(tip, x, y, W) {
  tip.hidden = false;
  const tw = tip.offsetWidth;
  let left = x + 14;
  if (left + tw > W - 4) left = x - tw - 14;
  tip.style.left = Math.max(0, left) + "px";
  tip.style.top = Math.max(0, y - 40) + "px";
}

/** Fill a tooltip with a heading and rows of [colorKeyClassOrHex|null, text]. */
function fillTip(tip, head, rows) {
  tip.innerHTML = "";
  tip.append(el("div", "t-head", head));
  for (const [color, text] of rows) {
    const d = el("div");
    if (color) { const k = el("i", "key"); k.style.background = color; d.append(k); }
    d.append(text);
    tip.append(d);
  }
}

/** Track pointer position on a canvas and redraw on move; optional click handler. */
function bindHover(canvas, redraw, onClick) {
  const set = (e) => {
    const r = canvas.getBoundingClientRect();
    canvas._hover = { x: e.clientX - r.left, y: e.clientY - r.top };
    redraw();
  };
  canvas.addEventListener("pointermove", set);
  canvas.addEventListener("pointerdown", set);
  canvas.addEventListener("pointerleave", () => { canvas._hover = null; redraw(); });
  if (onClick) canvas.addEventListener("click", (e) => {
    const r = canvas.getBoundingClientRect();
    onClick(e.clientX - r.left, e.clientY - r.top);
  });
}

function roundTopRect(ctx, x, y, w, h, r) {
  r = Math.min(r, w / 2, Math.abs(h));
  ctx.beginPath();
  ctx.moveTo(x, y + h);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h);
  ctx.closePath();
}

function drawYGrid(ctx, ticks, Y, pad, pw, fmt, zero) {
  const gridC = css("--grid"), txt2 = css("--text-secondary");
  ctx.font = "11px system-ui, sans-serif"; ctx.lineWidth = 1;
  ctx.textAlign = "left"; ctx.textBaseline = "middle";
  for (const t of ticks) {
    const y = Math.round(Y(t)) + 0.5;
    ctx.strokeStyle = zero !== undefined && t === zero ? "#555" : gridC;
    ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(pad.l + pw, y); ctx.stroke();
    ctx.fillStyle = txt2; ctx.fillText(fmt(t), pad.l + pw + 8, y);
  }
}

/** Place marker labels in rows so they don't overlap; returns row index per marker. */
function layoutLabels(ctx, items) {
  const rows = [];
  const order = items.map((m, k) => k).sort((a, b) => items[a].x - items[b].x);
  const out = new Array(items.length);
  for (const k of order) {
    const m = items[k];
    const w = ctx.measureText(m.label).width + 18;
    let r = 0;
    while (rows[r] !== undefined && rows[r] > m.x - w / 2 - 4) r++;
    rows[r] = m.x + w / 2;
    out[k] = r;
  }
  return out;
}

const Charts = {
  /**
   * Histogram on a continuous x axis with labelled vertical markers.
   * opts: { edges:[n+1], counts:[n], color, markers:[{x,label,color}], xFmt, tipHead(k), tipRows(k) }
   */
  histogram(canvas, tip, opts) {
    const { ctx, W, H } = setupCanvas(canvas);
    const { edges, counts, markers = [] } = opts;
    ctx.font = "11px system-ui, sans-serif";
    const pad = { l: 8, r: 48, t: 14 + 17 * Math.min(markers.length, 3), b: 26 };
    const pw = W - pad.l - pad.r, ph = H - pad.t - pad.b;
    const x0 = edges[0], x1 = edges[edges.length - 1];
    const X = (v) => pad.l + ((v - x0) / (x1 - x0)) * pw;
    const maxC = Math.max(1, ...counts);
    const total = counts.reduce((a, b) => a + b, 0) || 1;
    const Y = (c) => pad.t + (1 - c / (maxC * 1.08)) * ph;

    drawYGrid(ctx, niceTicks(0, (maxC * 1.08) / total, 3).map((f) => f * total), Y, pad, pw,
      (c) => Math.round((c / total) * 100) + "%", 0);

    // x ticks
    const txt2 = css("--text-secondary");
    ctx.fillStyle = txt2; ctx.textAlign = "center"; ctx.textBaseline = "top";
    for (const t of niceTicks(x0, x1, Math.max(3, Math.floor(pw / 80)))) {
      const x = X(t);
      if (x < pad.l + 10 || x > pad.l + pw - 10) continue;
      ctx.fillText(opts.xFmt(t), x, pad.t + ph + 7);
    }

    // bars with a 2px surface gap
    const hv = canvas._hover;
    let hk = -1;
    for (let k = 0; k < counts.length; k++) {
      const a = X(edges[k]) + 1, b = X(edges[k + 1]) - 1;
      if (hv && hv.x >= a - 1 && hv.x < b + 1 && hv.y > pad.t - 10 && hv.y < pad.t + ph) hk = k;
      if (!counts[k]) continue;
      const y = Y(counts[k]);
      roundTopRect(ctx, a, y, Math.max(1, b - a), pad.t + ph - y, 3);
      ctx.fillStyle = k === hk ? opts.hoverColor || "#8a8a8a" : opts.color;
      ctx.fill();
    }

    // markers
    ctx.font = "600 11px system-ui, sans-serif";
    const pos = markers.map((m) => {
      const off = m.x < x0 ? -1 : m.x > x1 ? 1 : 0;
      const x = clamp(X(m.x), pad.l + 1, pad.l + pw - 1);
      return { ...m, x, label: (off < 0 ? "◀ " : "") + m.label + (off > 0 ? " ▶" : "") };
    });
    const rows = layoutLabels(ctx, pos);
    pos.forEach((m, k) => {
      const ly = 6 + rows[k] * 17;
      ctx.strokeStyle = m.color; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(m.x, ly + 14); ctx.lineTo(m.x, pad.t + ph); ctx.stroke();
      const tw = ctx.measureText(m.label).width + 14;
      const lx = clamp(m.x - tw / 2, 0, W - tw);
      ctx.fillStyle = css("--surface-2");
      ctx.fillRect(lx - 2, ly - 1, tw + 4, 15);
      ctx.fillStyle = m.color; ctx.fillRect(lx + 1, ly + 3, 8, 8);
      ctx.fillStyle = css("--text-primary"); ctx.textAlign = "left"; ctx.textBaseline = "top";
      ctx.fillText(m.label, lx + 13, ly + 1);
    });
    ctx.font = "11px system-ui, sans-serif";

    if (hk >= 0 && tip) {
      fillTip(tip, opts.tipHead(hk), opts.tipRows(hk, counts[hk] / total));
      placeTip(tip, X((edges[hk] + edges[hk + 1]) / 2), Y(counts[hk]), W);
    } else if (tip) tip.hidden = true;
  },


};
