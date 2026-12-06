"use strict";
/*
 * Strategy Lab: the built-in strategies over every historical start month, plus a strategy the
 * player writes in Python (run by lab-worker.js through the same rules engine). Each gets its mean
 * annualized return and the share of random players (lab-random-worker.js) it beats.
 */

const Lab = (() => {
  const MONTHS = 360;                      // 30-year horizon
  const RANDOM_PLAYERS = 100;              // random players per start month
  const CODE_KEY = "stockPickerLabCode";
  let rendered = false;
  let worker = null, running = false, userRow = null, runningCode = "";
  let random = null;                       // sorted final values: RANDOM_PLAYERS per start month
  let randomReady = null;                  // Promise that resolves when random is filled in
  const rows = [];                         // { values, cell } for the "beats" column

  /* ---------- Results table ---------- */

  const pct = (v) => (v * 100).toFixed(2) + "%";
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;

  /** Share of random players a strategy beats on final value, averaged over start months. */
  function beatsRandom(values) {
    let sum = 0;
    for (let s = 0; s < values.length; s++) sum += Sim.percentile(random, values[s], s * RANDOM_PLAYERS, RANDOM_PLAYERS);
    return sum / values.length / 100;
  }

  function fillBeats(r) {
    r.cell.textContent = random ? Math.round(beatsRandom(r.values) * 100) + "%" : "…";
  }

  function row(name, returns, values, opts = {}) {
    const tr = el("tr", opts.cls);
    const nameTd = el("td");
    nameTd.append(el("div", "strat-name", name));
    const ret = el("td");
    ret.append(el("div", "cell-main", pct(mean(returns)) + " a year"));
    const beats = el("td");
    const cell = el("div", "cell-main");
    beats.append(cell);
    tr.append(nameTd, ret, beats);
    const r = { values, cell };
    rows.push(r);
    fillBeats(r);
    return tr;
  }

  /** Simulate the random players in a worker; fill in the "beats" column when they're done. */
  function startRandom() {
    randomReady = new Promise((resolve) => {
      const w = new Worker("lab-random-worker.js", { type: "module" });
      w.onmessage = (ev) => {
        if (ev.data.type !== "done") return;
        random = ev.data.finals;
        w.terminate();
        rows.forEach(fillBeats);
        resolve();
      };
      w.onerror = () => rows.forEach((r) => { r.cell.textContent = "—"; });
      w.postMessage({ months: MONTHS, players: RANDOM_PLAYERS });
    });
  }

  function render() {
    if (rendered) return;
    rendered = true;
    const ctx = GAME_CTX;
    const starts = ctx.n - MONTHS + 1;
    startRandom();
    const head = el("tr");
    const th = (label, sub) => {
      const t = el("th", null, label);
      if (sub) t.append(el("div", "th-sub", sub));
      return t;
    };
    head.append(
      th("Strategy"),
      th("Annualized return", `time-weighted · ${MONTHS} months · mean of ${starts.toLocaleString()} starts`),
      th("Beats random players", `final value · ${RANDOM_PLAYERS} per start`));
    $("lab-head").append(head);

    for (const st of Sim.STRATEGIES) {
      const returns = new Float64Array(starts), values = new Float64Array(starts);
      for (let s = 0; s < starts; s++) {
        const r = Sim.runTarget(ctx, s, MONTHS, st);
        returns[s] = r.annualReturn;
        values[s] = r.value;
      }
      $("lab-table").append(row(st.name, returns, values));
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
      const returns = new Float64Array(msg.returns), values = new Float64Array(msg.values);
      if (userRow) { userRow.remove(); rows.splice(rows.findIndex((r) => r.tr === userRow), 1); }
      userRow = row(msg.name, returns, values, { cls: "user-row" });
      rows[rows.length - 1].tr = userRow;
      $("lab-table").append(userRow);
      userRow.scrollIntoView({ block: "nearest", behavior: "smooth" });
      const code = runningCode, avg = mean(returns);
      const done = `Done in ${(msg.ms / 1000).toFixed(1)} s: ${pct(avg)} a year`;
      status(done + (random ? "" : "…"));
      randomReady.then(() => {
        const beats = beatsRandom(values);
        if (rows.some((r) => r.values === values)) status(`${done}, beats ${Math.round(beats * 100)}% of random players.`);
        let worst = Infinity, best = -Infinity;
        for (const v of returns) { worst = Math.min(worst, v); best = Math.max(best, v); }
        History.saveStrategy({
          name: msg.name, code, start: msg.start, months: MONTHS, starts: returns.length,
          mean: avg, worst, best, beatsRandom: beats, randomPlayers: RANDOM_PLAYERS,
          bankrupt: msg.bankrupt, ms: msg.ms, pyodide: LabPy.PYODIDE_VERSION,
        });
      });
    }
  }

  return { show: () => requestAnimationFrame(render) };
})();
