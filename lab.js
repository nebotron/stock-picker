"use strict";
/*
 * Strategy Lab: mean outcomes of the built-in strategies over every historical start month, plus
 * a strategy the player writes in Python (run by lab-worker.js through the same rules engine).
 */

const Lab = (() => {
  const MONTHS = 360;                      // 30-year horizon
  const CODE_KEY = "stockPickerLabCode";
  const BASELINE = "each-dollar";
  let rendered = false;
  let baseline = null;                     // per-start annual returns of the baseline strategy
  let worker = null, running = false, userRow = null, runningCode = "";

  /* ---------- Results table ---------- */

  function summarize(returns) {
    let sum = 0, worst = Infinity, beats = 0;
    for (let s = 0; s < returns.length; s++) {
      sum += returns[s];
      worst = Math.min(worst, returns[s]);
      if (baseline && returns[s] > baseline[s] + 1e-12) beats++;
    }
    return { mean: sum / returns.length, worst, beats: beats / returns.length };
  }

  const pct = (v) => (v * 100).toFixed(2) + "%";

  function row(name, desc, returns, opts = {}) {
    const sm = summarize(returns);
    const tr = el("tr", opts.cls);
    const nameTd = el("td");
    nameTd.append(el("div", "strat-name", name));
    if (desc) nameTd.append(el("div", "strat-desc", desc));
    const ret = el("td");
    ret.append(el("div", "cell-main", pct(sm.mean) + " a year"));
    const beats = el("td");
    beats.append(el("div", "cell-main", opts.isBaseline ? "—" : Math.round(sm.beats * 100) + "%"));
    const worst = el("td");
    worst.append(el("div", "cell-main", pct(sm.worst)));
    if (opts.bankrupt) worst.append(el("div", "cell-sub down", `${opts.bankrupt} bankrupt`));
    tr.append(nameTd, ret, beats, worst);
    return tr;
  }

  function render() {
    if (rendered) return;
    rendered = true;
    const ctx = GAME_CTX;
    const starts = ctx.n - MONTHS + 1;
    const head = el("tr");
    const th = (label, sub) => {
      const t = el("th", null, label);
      if (sub) t.append(el("div", "th-sub", sub));
      return t;
    };
    head.append(
      th("Strategy"),
      th("Annualized return", `time-weighted · ${MONTHS} months · mean of ${starts.toLocaleString()} starts`),
      th("Beats investing all income", "share of start months"),
      th("Worst start", "annualized return"));
    $("lab-head").append(head);

    const runAll = (st) => {
      const out = new Float64Array(starts);
      for (let s = 0; s < starts; s++) out[s] = Sim.runTarget(ctx, s, MONTHS, st).annualReturn;
      return out;
    };
    baseline = runAll(Sim.STRATEGIES.find((t) => t.id === BASELINE));
    for (const st of Sim.STRATEGIES) {
      const returns = st.id === BASELINE ? baseline : runAll(st);
      $("lab-table").append(row(st.name, st.describe, returns, { isBaseline: st.id === BASELINE }));
    }
    setupEditor();
  }

  /* ---------- Editor ---------- */

  function setupEditor() {
    const ta = $("lab-code"), pick = $("lab-example");
    pick.append(el("option", null, "…an example"));
    for (const ex of LabPy.EXAMPLES) {
      const o = el("option", null, ex.label);
      o.value = ex.id;
      pick.append(o);
    }
    pick.value = pick.options[0].value;
    pick.addEventListener("change", () => {
      const ex = LabPy.EXAMPLES.find((e) => e.id === pick.value);
      pick.selectedIndex = 0;
      if (!ex) return;
      const edited = ta.value.trim() && !LabPy.EXAMPLES.some((e) => e.code === ta.value);
      if (edited && !confirm("Replace your code with this example?")) return;
      ta.value = ex.code;
      autosize();
      save();
    });

    let saved = null;
    try { saved = localStorage.getItem(CODE_KEY); } catch (e) { /* storage blocked */ }
    ta.value = saved || LabPy.EXAMPLES[0].code;
    autosize();
    ta.addEventListener("input", () => { autosize(); save(); });
    ta.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); runCode(); return; }
      if (e.key === "Tab" && !e.altKey && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        indent(ta, e.shiftKey);
        save();
      }
    });
    $("lab-run").addEventListener("click", runCode);
    $("lab-stop").addEventListener("click", stop);
    startWorker();               // start loading Python in the background
  }

  function save() {
    try { localStorage.setItem(CODE_KEY, $("lab-code").value); } catch (e) { /* storage blocked */ }
  }

  function autosize() {
    const ta = $("lab-code");
    const lines = ta.value.split("\n").length;
    ta.rows = Math.max(12, Math.min(40, lines + 1));
  }

  /** Tab indents (Shift+Tab dedents) the selected lines by 4 spaces; with no selection, inserts spaces. */
  function indent(ta, out) {
    const v = ta.value, a = ta.selectionStart, b = ta.selectionEnd;
    if (a === b && !out) {
      ta.setRangeText("    ", a, b, "end");
      return;
    }
    const lineStart = v.lastIndexOf("\n", a - 1) + 1;
    const end = b > a && v[b - 1] === "\n" ? b - 1 : b;
    const block = v.slice(lineStart, end);
    const next = block.split("\n").map((L) => out ? L.replace(/^ {1,4}/, "") : "    " + L).join("\n");
    ta.setRangeText(next, lineStart, end, "select");
  }

  /* ---------- Running ---------- */

  function startWorker() {
    if (worker) return;
    worker = new Worker("lab-worker.js", { type: "module" });
    worker.onmessage = onMessage;
    worker.onerror = (e) => { finish(); showError("Worker error: " + (e.message || e)); };
    if (!running) status("Loading Python…");
    worker.postMessage({ type: "load" });
  }

  function status(text) { $("lab-status").textContent = text; }

  /** Show an error under any printed output. */
  function showError(text) {
    const out = $("lab-output");
    const printed = out.hidden ? "" : out.textContent;
    out.hidden = false;
    out.textContent = "";
    if (printed) out.append(printed);
    out.append(el("span", "err", text));
  }

  function appendOutput(line) {
    const out = $("lab-output");
    out.hidden = false;
    out.append(line + "\n");
  }

  function runCode() {
    if (running) return;
    startWorker();
    running = true;
    $("lab-run").disabled = true;
    $("lab-stop").hidden = false;
    $("lab-output").hidden = true;
    $("lab-output").textContent = "";
    $("lab-progress").hidden = false;
    $("lab-progress-bar").style.width = "0%";
    status("Loading Python…");
    runningCode = $("lab-code").value;   // the code as it was when Run was pressed
    worker.postMessage({ type: "run", code: runningCode, months: MONTHS });
  }

  function finish() {
    running = false;
    $("lab-run").disabled = false;
    $("lab-stop").hidden = true;
    $("lab-progress").hidden = true;
  }

  function stop() {
    if (worker) worker.terminate();
    worker = null;
    finish();
    status("Stopped.");
  }

  function dateOf(i) {
    const [y, m] = DATA.start.split("-").map(Number);
    const t = y * 12 + (m - 1) + i;
    return new Date(Date.UTC(Math.floor(t / 12), t % 12, 1))
      .toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
  }

  function onMessage(ev) {
    const msg = ev.data;
    if (msg.type === "ready") {
      if (running) status("Running…");
      else if ($("lab-status").textContent.startsWith("Loading")) status("Python ready. Ctrl+Enter runs your code.");
    } else if (msg.type === "progress") {
      $("lab-progress-bar").style.width = (msg.f * 100).toFixed(1) + "%";
      status(`Running… ${Math.round(msg.f * 100)}%`);
    } else if (msg.type === "print") {
      appendOutput(msg.line);
    } else if (msg.type === "error") {
      finish();
      let text = msg.error;
      if (msg.where) text += `\n\n(in ${dateOf(msg.where.i)}, month ${msg.where.k + 1} of the run)`;
      showError(text);
      status(msg.loading ? "Python failed to load. Check your connection and try again." : "Your code raised an error.");
    } else if (msg.type === "done") {
      finish();
      const returns = new Float64Array(msg.returns);
      if (userRow) userRow.remove();
      userRow = row(msg.name, "Your Python strategy", returns, { cls: "user-row", bankrupt: msg.bankrupt });
      $("lab-table").append(userRow);
      const sm = summarize(returns);
      status(`Done in ${(msg.ms / 1000).toFixed(1)} s: ${pct(sm.mean)} a year, ` +
        `beats investing all income in ${Math.round(sm.beats * 100)}% of start months.`);
      userRow.scrollIntoView({ block: "nearest", behavior: "smooth" });
      let best = -Infinity;
      for (const v of returns) best = Math.max(best, v);
      History.saveStrategy({
        name: msg.name, code: runningCode, start: msg.start, months: MONTHS, starts: returns.length,
        mean: sm.mean, worst: sm.worst, best, beats: sm.beats, bankrupt: msg.bankrupt, ms: msg.ms,
        pyodide: LabPy.PYODIDE_VERSION,
      });
    }
  }

  return { show: () => requestAnimationFrame(render) };
})();
