"use strict";
/* Strategy Lab: run a rule over every historical start date and rate it against random players. */

const Lab = (() => {
  const M = 250;                       // random players per start date
  const sweeps = {};                   // settings key -> sweep result (+ derived band)
  const ctxCache = {};
  let worker = null, pending = null, reqId = 0;
  let current = null;                  // evaluated view data for redraws

  const settings = () => ({
    years: +$("lab-years").value,
    apy: $("lab-apy").value === "hist" ? "hist" : +$("lab-apy").value,
    div: $("lab-div").checked,
  });
  const keyOf = (st) => `${st.years}|${st.apy}|${st.div}`;
  const ctxFor = (st) => (ctxCache[`${st.apy}|${st.div}`] ||= Sim.prepare(DATA, st));

  function init() {
    const sel = $("lab-strategy");
    for (const [k, st] of Object.entries(Sim.STRATEGIES)) sel.append(new Option(st.name, k));
    sel.value = "dip";
    sel.onchange = () => { syncParam(true); evaluate(); };
    $("lab-param").oninput = () => { syncParam(false); scheduleEval(); };
    for (const id of ["lab-years", "lab-apy", "lab-div"]) $(id).onchange = () => refresh();
    syncParam(true);

    worker = new Worker("worker.js");
    worker.postMessage({ type: "data", data: DATA });
    worker.onmessage = onWorker;

    const redraw = () => draw();
    bindHover($("lab-line"), redraw, (x) => {
      if (!current) return;
      const s = $("lab-line")._pick(x);
      startGameAt(s, current.st);
    });
    bindHover($("lab-bars"), redraw);
    window.addEventListener("resize", redraw);
  }

  function syncParam(reset) {
    const st = Sim.STRATEGIES[$("lab-strategy").value];
    const wrap = $("lab-param-wrap"), inp = $("lab-param");
    if (!st.param) { wrap.hidden = true; $("lab-desc").textContent = st.describe(); return; }
    wrap.hidden = false;
    if (reset) Object.assign(inp, { min: st.param.min, max: st.param.max, step: st.param.step, value: st.param.def });
    $("lab-param-label").textContent = st.param.label;
    $("lab-param-out").textContent = st.param.fmt(+inp.value);
    $("lab-desc").textContent = st.describe(+inp.value);
  }

  let evalTimer = null;
  function scheduleEval() { clearTimeout(evalTimer); evalTimer = setTimeout(evaluate, 60); }

  /** Make sure the random-player sweep for the current settings exists, then evaluate. */
  function refresh() {
    const st = settings();
    const key = keyOf(st);
    if (sweeps[key]) { evaluate(); return; }
    if (pending && pending.key === key) return;
    pending = { key, id: ++reqId, st };
    $("lab-progress").hidden = false;
    $("lab-summary").classList.add("busy");
    $("lab-progress-fill").style.width = "0%";
    $("lab-progress-text").textContent = `Simulating ${M} random players for every ${st.years}-year period since 1871…`;
    worker.postMessage({ type: "sweep", id: pending.id, settings: { apy: st.apy, div: st.div }, years: st.years, m: M });
  }

  function onWorker(e) {
    const msg = e.data;
    if (!pending || msg.id !== pending.id) return;
    if (msg.type === "progress") { $("lab-progress-fill").style.width = (msg.f * 100).toFixed(0) + "%"; return; }
    const sw = { periods: msg.periods, n: msg.n, m: msg.m, dca: msg.dca, rand: msg.rand };
    // Random band (5th-95th percentile) and median, relative to buying every month.
    sw.bandLo = new Float64Array(sw.periods); sw.bandHi = new Float64Array(sw.periods); sw.randMed = new Float64Array(sw.periods);
    for (let s = 0; s < sw.periods; s++) {
      const off = s * sw.m;
      sw.bandLo[s] = Sim.quantile(sw.rand, 0.05, off, sw.m) / sw.dca[s] - 1;
      sw.bandHi[s] = Sim.quantile(sw.rand, 0.95, off, sw.m) / sw.dca[s] - 1;
      sw.randMed[s] = Sim.quantile(sw.rand, 0.5, off, sw.m) / sw.dca[s] - 1;
    }
    // Light smoothing (13-month centered average) so sampling noise in the band doesn't dominate the chart.
    sw.bandLoS = smooth(sw.bandLo, 6); sw.bandHiS = smooth(sw.bandHi, 6);
    sweeps[pending.key] = sw;
    pending = null;
    $("lab-progress").hidden = true;
    $("lab-summary").classList.remove("busy");
    refresh();   // settings may have changed meanwhile
  }

  function smooth(a, h) {
    const out = new Float64Array(a.length);
    for (let i = 0; i < a.length; i++) {
      let t = 0, c = 0;
      for (let j = Math.max(0, i - h); j <= Math.min(a.length - 1, i + h); j++) { t += a[j]; c++; }
      out[i] = t / c;
    }
    return out;
  }

  /** Evaluate one strategy on every start date against a sweep. */
  function score(st, sw, key, value) {
    const ctx = ctxFor(st);
    const rel = new Float64Array(sw.periods), pct = new Float64Array(sw.periods);
    for (let s = 0; s < sw.periods; s++) {
      const v = Sim.runStrategy(ctx, s, sw.n, key, value);
      rel[s] = v / sw.dca[s] - 1;
      pct[s] = Sim.percentile(sw.rand, v, s * sw.m, sw.m);
    }
    return summarize(rel, pct);
  }

  function summarize(rel, pct) {
    const n = rel.length;
    let win = 0, sumP = 0, best = 0, worst = 0;
    for (let s = 0; s < n; s++) {
      if (rel[s] > 1e-9) win++;
      sumP += pct[s];
      if (rel[s] > rel[best]) best = s;
      if (rel[s] < rel[worst]) worst = s;
    }
    const sorted = Float64Array.from(rel).sort();
    const avgPct = sumP / n;
    return { rel, pct, avgPct, grade: Sim.grade(avgPct), win: win / n, med: Sim.quantile(sorted, 0.5), best, worst };
  }

  function evaluate() {
    const st = settings();
    const sw = sweeps[keyOf(st)];
    if (!sw) { refresh(); return; }
    const key = $("lab-strategy").value;
    const strat = Sim.STRATEGIES[key];
    const value = strat.param ? +$("lab-param").value : undefined;
    const mine = score(st, sw, key, value);
    const mono = score(st, sw, "monthly");

    // Comparison table: presets plus the chosen strategy.
    const presets = [
      ["monthly", undefined, css("--series-mkt")],
      ["dip", 90, css("--series-dip")],
      ["dip", 80, null],
      ["ma", 12, null],
      ["saveup", 12, null],
      ["never", undefined, css("--series-save")],
    ];
    const rows = [];
    const label = (k, v) => Sim.STRATEGIES[k].name + (Sim.STRATEGIES[k].param ? ` (${Sim.STRATEGIES[k].param.fmt(v)})` : "");
    rows.push({ name: "Your strategy: " + label(key, value), r: mine, color: css("--series-you"), mine: true });
    for (const [k, v, color] of presets) {
      if (k === key && v === value) continue;
      rows.push({ name: label(k, v), r: k === "monthly" ? mono : score(st, sw, k, v), color });
    }
    // Typical random player: 50th percentile by construction.
    const rp = new Float64Array(sw.periods).fill(50);
    rows.push({ name: "Typical random player", r: summarize(sw.randMed, rp), color: css("--random") });

    current = { st, sw, key, value, mine, mono, rows };
    render();
  }

  function render() {
    const { st, sw, mine, mono, rows } = current;
    const when = (s) => `${dateLabel(s)} start`;
    $("lab-grade").textContent = mine.grade;
    $("lab-grade").dataset.grade = mine.grade[0];
    $("lab-grade-word").textContent = GRADE_WORDS[mine.grade];
    $("lab-grade-text").textContent =
      `On average this strategy beat ${Math.round(mine.avgPct)}% of random players across ${sw.periods.toLocaleString()} ` +
      `${st.years}-year periods. Buying every month averaged the ${ordinal(mono.avgPct)} percentile (grade ${mono.grade}).`;
    $("lab-s-pct").textContent = ordinal(mine.avgPct);
    $("lab-s-pct-sub").textContent = `Buy every month: ${ordinal(mono.avgPct)}`;
    $("lab-s-win").textContent = Math.round(mine.win * 100) + "%";
    setSigned("lab-s-med", mine.med);
    setSigned("lab-s-best", mine.rel[mine.best]);
    $("lab-s-best-when").textContent = when(mine.best);
    setSigned("lab-s-worst", mine.rel[mine.worst]);
    $("lab-s-worst-when").textContent = when(mine.worst);

    const tb = $("lab-table");
    tb.innerHTML = "";
    for (const row of rows) {
      const tr = el("tr", row.mine ? "mine" : null);
      const a = el("td");
      if (row.color) { const k = el("i", "key"); k.style.background = row.color; a.append(k); }
      a.append(row.name);
      const r = row.r;
      tr.append(a, cell(el("span", "grade-chip", r.grade)), el("td", null, ordinal(r.avgPct)),
        el("td", null, Math.round(r.win * 100) + "%"), signed(r.med), signed(r.rel[r.worst]), signed(r.rel[r.best]));
      tb.append(tr);
    }
    draw();
  }

  const cell = (child) => { const td = el("td"); td.append(child); return td; };
  function signed(v) {
    return el("td", Math.abs(v) < 5e-4 ? null : v > 0 ? "up" : "down", Math.abs(v) < 5e-4 ? "±0%" : fmtPct(v));
  }
  function setSigned(id, v) {
    const e = $(id);
    e.textContent = Math.abs(v) < 5e-4 ? "±0%" : fmtPct(v);
    e.className = "value " + (Math.abs(v) < 5e-4 ? "" : v > 0 ? "up" : "down");
  }

  function draw() {
    if (!current || $("lab").hidden) return;
    const { sw, mine, mono } = current;
    const n = sw.periods;
    const zeros = new Float64Array(n);
    const span = Math.max(...mine.rel) - Math.min(...mine.rel);
    Charts.lineBand($("lab-line"), $("lab-line-tip"), {
      n,
      xLabelAt: (s) => (monthOf(s) === 0 && yearOf(s) % 10 === 0 ? String(yearOf(s)) : null),
      xName: (s) => `${dateLabel(s)} – ${dateLabel(s + sw.n - 1)}`,
      band: { lo: sw.bandLoS, hi: sw.bandHiS, color: css("--band"), key: "#555", name: "Middle 90% of random" },
      lines: [
        { name: "Buy every month", color: css("--series-mkt"), values: zeros, width: 1.5 },
        { name: "Your strategy", color: css("--series-you"), values: mine.rel },
      ],
      yFmt: (v) => fmtPct(v, span < 0.1 ? 1 : 0),
      extraRows: (s) => [[null, `Rank among random players: ${ordinal(mine.pct[s])}`]],
    });

    const bins = 10;
    const hist = (pct) => {
      const c = new Array(bins).fill(0);
      for (const p of pct) c[Math.min(bins - 1, Math.floor(p / (100 / bins)))]++;
      return c.map((x) => x / pct.length);
    };
    const labels = Array.from({ length: bins }, (_, k) => `${k * 10}–${k * 10 + 10}`);
    Charts.groupedBars($("lab-bars"), $("lab-bars-tip"), {
      labels,
      series: [
        { name: "Your strategy", color: css("--series-you"), values: hist(mine.pct) },
        { name: "Buy every month", color: css("--series-mkt"), values: hist(mono.pct) },
      ],
      yFmt: (v) => Math.round(v * 100) + "%",
      tipHead: (k) => `Ranked ${labels[k]}th percentile`,
    });
  }

  function show() { refresh(); requestAnimationFrame(draw); }

  return { init, show, draw };
})();
