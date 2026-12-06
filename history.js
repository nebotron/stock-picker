"use strict";
/*
 * Play history: every game session is saved to the iNaturalistReactNative project's Firebase
 * Realtime Database under its own key, stockPickerGame/sessions/<sessionId>, via the REST API.
 * That database accepts unauthenticated writes; reads need auth, so players can't see each
 * other's games. Sessions carry a random anonymous player id, never personal data.
 *
 * A session holds the settings and every monthly decision, which with data/sp500.json (and
 * Sim.playGame) reconstructs the whole game; it also carries a per-month trace, a progress
 * snapshot (updated on every save) and the final result so it can be read without replaying.
 * See scripts/replay_session.js.
 *
 * A session is first saved when the player makes their first decision (not on page load).
 * Sessions from the same browser share playerId (kept in localStorage) and are indexed under
 * stockPickerGame/players/<playerId>: { client, sessions: { <sessionId>: startedAt } }.
 *
 * Every Strategy Lab Python program that runs without errors is saved to
 * stockPickerGame/strategies/<runId> (code and results) and indexed under
 * stockPickerGame/players/<playerId>/strategies/<runId>.
 */
const History = (() => {
  const FIREBASE_URL = "https://inaturalist-9001d-default-rtdb.firebaseio.com";
  const PATH = "stockPickerGame/sessions";
  const SCHEMA_VERSION = 5;           // v5: monthly rate = annual / 12; v4: income grows with inflation; v3: progress snapshot, client identity
  const SAVE_EVERY = 12;               // months between progress saves

  const PLAYERS = "stockPickerGame/players";
  const STRATEGIES = "stockPickerGame/strategies";

  let session = null;
  let lastSaved = 0;
  let getProgress = null;            // app callback: snapshot of the game so far

  const r6 = (v) => Math.round(v * 1e6) / 1e6;
  const randomId = (len) => {
    const a = new Uint8Array(len);
    crypto.getRandomValues(a);
    return Array.from(a, (b) => "0123456789abcdefghijklmnopqrstuvwxyz"[b % 36]).join("");
  };

  /** Coarse, non-identifying description of this browser, to tell clients apart at a glance. */
  function clientInfo() {
    const ua = navigator.userAgent;
    const os = /iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "macOS"
      : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "other";
    const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /CriOS|Chrome\//.test(ua) ? "Chrome"
      : /Safari\//.test(ua) ? "Safari" : "other";
    let tz = "";
    try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch { /* ignore */ }
    return {
      label: `${browser} on ${os}`,
      os, browser, language: navigator.language || "", timeZone: tz,
      screen: `${screen.width}x${screen.height}`,
      touch: navigator.maxTouchPoints > 0,
      userAgent: ua.slice(0, 200),
      url: location.origin + location.pathname,
    };
  }

  /** How many games this browser has started (1 for the first). */
  function nextSessionNumber() {
    try {
      const n = (+localStorage.getItem("stockPickerSessionCount") || 0) + 1;
      localStorage.setItem("stockPickerSessionCount", String(n));
      return n;
    } catch { return null; }
  }

  function playerId() {
    try {
      let id = localStorage.getItem("stockPickerPlayerId");
      if (!id) { id = "p_" + randomId(16); localStorage.setItem("stockPickerPlayerId", id); }
      return id;
    } catch { return "p_anon_" + randomId(8); }
  }

  /** Called when a game starts. progress() returns the current snapshot for each save. */
  function start(cfg, progress) {
    const now = new Date();
    getProgress = progress || null;
    lastSaved = 0;
    session = {
      v: SCHEMA_VERSION,
      game: "beat-the-market",
      // Sortable id: start time, then randomness.
      id: now.toISOString().replace(/[-:.TZ]/g, "").slice(0, 14) + "_" + randomId(8),
      playerId: playerId(),
      playerSessionNumber: null,                // nth game from this browser; set on first save
      startedAt: now.toISOString(),
      updatedAt: now.toISOString(),
      finishedAt: null,
      status: "playing",
      client: clientInfo(),
      settings: {
        startIndex: cfg.s,                       // index into data/sp500.json arrays
        startMonth: monthKey(cfg.s),             // calendar month of month 0 (hidden from the player)
        maxMonths: cfg.n,                        // months of data available; the player decides when to stop
        crowdSeed: cfg.crowdSeed,                // seed of the 1,000 random players (Sim.crowd)
        monthlyIncome: 1,                        // in month 0; then 1 x cpi[i] / cpi[startIndex]
        incomeGrowth: "cpi",                     // absent in sessions saved before v4: a flat $1
        maxLeverage: Sim.MAX_LEVERAGE,
        rates: "cash earns data/sp500.json save[] (high-yield savings), debt costs margin[] (retail margin); " +
          "nominal annual %, a month's rate is annual / 12",
        monthlyRate: "apr",                      // annual / 12; absent before v5: (1 + annual)^(1/12)
        ratesModel: DATA.ratesModel,
        dividendsReinvested: true,
        decisionRule: "x in [-1,1] each month (none in the final month played): x>0 buys x*max(0, 1.5*netWorth - stock), " +
          "x<0 sells -x of stock; margin check before each monthly income",
        data: { start: DATA.start, end: DATA.end, months: DATA.price.length },
      },
      decisions: [],                            // x per month (index = month)
      trades: [],                               // { m, x, amt } amt: + bought / - sold dollars
      marginCalls: [],                          // { m, amt } forced sales
      trace: { price: [], cash: [], stock: [], netWorth: [], market: [], savings: [] },
      progress: null,                           // latest snapshot, updated on every save
      result: null,
    };
  }

  /** Record one month's state (after that month's trade, if any). */
  function recordMonth(m, st) {
    if (!session) return;
    const t = session.trace;
    t.price[m] = r6(st.price); t.cash[m] = r6(st.cash); t.stock[m] = r6(st.stock);
    t.netWorth[m] = r6(st.netWorth); t.market[m] = r6(st.market); t.savings[m] = r6(st.savings);
  }

  function decision(m, x, amt) {
    if (!session) return;
    session.decisions[m] = x;
    session.trades.push({ m, x, amt: r6(amt) });
    if (session.playerSessionNumber == null) {    // first decision: the session starts being saved
      session.playerSessionNumber = nextSessionNumber();
      lastSaved = m;
      save().then(() => indexPlayer());
    } else if (m - lastSaved >= SAVE_EVERY) { lastSaved = m; save(); }
  }

  function marginCall(m, amt) {
    if (session) session.marginCalls.push({ m, amt: r6(amt) });
  }

  function finish(result) {
    if (!session) return;
    session.status = result.bankrupt ? "bankrupt" : "finished";
    session.finishedAt = new Date().toISOString();
    session.result = r6obj(result);
    session.progress = r6obj(result);
    if (!started()) return;                     // no decisions made: nothing worth saving
    save();
  }

  const r6obj = (o) => o && Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === "number" ? r6(v) : v]));

  /** Whether the session has been saved at least once (i.e. the player made a decision). */
  const started = () => session && session.playerSessionNumber != null;

  /** Add this session to the player's index, with the latest client description. */
  function indexPlayer() {
    const base = `${FIREBASE_URL}/${PLAYERS}/${session.playerId}`;
    const put = (path, body) => fetch(`${base}/${path}.json`, {
      method: "PUT", body: JSON.stringify(body), headers: { "Content-Type": "application/json" },
    }).catch(() => false);
    put(`sessions/${session.id}`, session.startedAt);
    put("client", session.client);
    put("lastSeen", new Date().toISOString());
  }

  /** PUT the whole session (idempotent). keepalive lets it complete while the page unloads. */
  function save() {
    if (!started()) return Promise.resolve(false);
    session.updatedAt = new Date().toISOString();
    if (getProgress && session.status === "playing") {
      try { session.progress = r6obj(getProgress()); } catch { /* keep the last snapshot */ }
    }
    const body = JSON.stringify(session, (k, v) => (v === undefined ? null : v));
    return fetch(`${FIREBASE_URL}/${PATH}/${session.id}.json`, {
      method: "PUT", body, keepalive: body.length < 60000,
      headers: { "Content-Type": "application/json" },
    }).then((r) => r.ok).catch(() => false);
  }

  function monthKey(i) {
    const [y, mo] = DATA.start.split("-").map(Number);
    const t = y * 12 + (mo - 1) + i;
    return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
  }

  /** Save one successful Strategy Lab run: the Python code and its results. */
  function saveStrategy(run) {
    const now = new Date().toISOString();
    const id = now.replace(/[-:.TZ]/g, "").slice(0, 14) + "_" + randomId(8);
    const pid = playerId();
    const record = {
      v: 1,
      kind: "strategy-lab",
      id, playerId: pid, createdAt: now,
      client: clientInfo(),
      name: run.name,
      code: run.code,
      start: run.start,
      settings: {
        months: run.months, starts: run.starts, maxLeverage: Sim.MAX_LEVERAGE,
        data: { start: DATA.start, end: DATA.end, months: DATA.price.length },
        pyodide: run.pyodide,
      },
      result: r6obj({
        meanAnnualReturn: run.mean, worstAnnualReturn: run.worst, bestAnnualReturn: run.best,
        beatsRandomShare: run.beatsRandom, randomPlayersPerStart: run.randomPlayers,
        bankrupt: run.bankrupt, runMs: Math.round(run.ms),
      }),
    };
    const put = (path, body) => fetch(`${FIREBASE_URL}/${path}.json`, {
      method: "PUT", body: JSON.stringify(body), headers: { "Content-Type": "application/json" },
    }).then((r) => r.ok).catch(() => false);
    return Promise.all([
      put(`${STRATEGIES}/${id}`, record),
      put(`${PLAYERS}/${pid}/strategies/${id}`, now),
      put(`${PLAYERS}/${pid}/lastSeen`, now),
    ]).then((oks) => oks[0]);
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && started() && session.status === "playing") save();
  });

  return { start, recordMonth, decision, marginCall, finish, save, monthKey, saveStrategy,
    current: () => session };
})();
