"use strict";
/*
 * Play history: every game session is saved to the iNaturalistReactNative project's Firebase
 * Realtime Database under its own key, stockPickerGame/sessions/<sessionId>, via the REST API.
 * That database accepts unauthenticated writes; reads need auth, so players can't see each
 * other's games. Sessions carry a random anonymous player id, never personal data.
 *
 * A session holds the settings and every monthly decision, which with data/sp500.json (and
 * Sim.playGame) reconstructs the whole game; it also carries a per-month trace and the result
 * so it can be read without replaying. See scripts/replay_session.js.
 */
const History = (() => {
  const FIREBASE_URL = "https://inaturalist-9001d-default-rtdb.firebaseio.com";
  const PATH = "stockPickerGame/sessions";
  const SCHEMA_VERSION = 2;           // v2: consumer savings / margin rates (data/sp500.json save[], margin[])
  const SAVE_EVERY = 12;               // months between progress saves

  let session = null;
  let lastSaved = 0;

  const r6 = (v) => Math.round(v * 1e6) / 1e6;
  const randomId = (len) => {
    const a = new Uint8Array(len);
    crypto.getRandomValues(a);
    return Array.from(a, (b) => "0123456789abcdefghijklmnopqrstuvwxyz"[b % 36]).join("");
  };

  function playerId() {
    try {
      let id = localStorage.getItem("stockPickerPlayerId");
      if (!id) { id = "p_" + randomId(16); localStorage.setItem("stockPickerPlayerId", id); }
      return id;
    } catch { return "p_anon_" + randomId(8); }
  }

  /** Called when a game starts. */
  function start(cfg) {
    const now = new Date();
    session = {
      v: SCHEMA_VERSION,
      game: "beat-the-market",
      // Sortable id: start time, then randomness.
      id: now.toISOString().replace(/[-:.TZ]/g, "").slice(0, 14) + "_" + randomId(8),
      playerId: playerId(),
      startedAt: now.toISOString(),
      updatedAt: now.toISOString(),
      finishedAt: null,
      status: "playing",
      client: { userAgent: navigator.userAgent.slice(0, 200), url: location.origin + location.pathname },
      settings: {
        startIndex: cfg.s,                       // index into data/sp500.json arrays
        startMonth: monthKey(cfg.s),             // calendar month of month 0 (hidden from the player)
        maxMonths: cfg.n,                        // months of data available; the player decides when to stop
        crowdSeed: cfg.crowdSeed,                // seed of the 1,000 random players (Sim.crowd)
        monthlyIncome: 1,
        maxLeverage: Sim.MAX_LEVERAGE,
        rates: "cash earns data/sp500.json save[] (high-yield savings), debt costs margin[] (retail margin); " +
          "annual %, compounded monthly",
        ratesModel: DATA.ratesModel,
        dividendsReinvested: true,
        decisionRule: "x in [-1,1] each month (none in the final month played): x>0 buys x*max(0, 1.5*netWorth - stock), " +
          "x<0 sells -x of stock; margin check before each monthly $1",
        data: { start: DATA.start, end: DATA.end, months: DATA.price.length },
      },
      decisions: [],                            // x per month (index = month)
      trades: [],                               // { m, x, amt } amt: + bought / - sold dollars
      marginCalls: [],                          // { m, amt } forced sales
      trace: { price: [], cash: [], stock: [], netWorth: [], market: [], savings: [] },
      result: null,
    };
    save();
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
    if (m - lastSaved >= SAVE_EVERY) { lastSaved = m; save(); }
  }

  function marginCall(m, amt) {
    if (session) session.marginCalls.push({ m, amt: r6(amt) });
  }

  function finish(result) {
    if (!session) return;
    session.status = result.bankrupt ? "bankrupt" : "finished";
    session.finishedAt = new Date().toISOString();
    session.result = Object.fromEntries(Object.entries(result).map(([k, v]) => [k, typeof v === "number" ? r6(v) : v]));
    save();
  }

  /** PUT the whole session (idempotent). keepalive lets it complete while the page unloads. */
  function save() {
    if (!session) return Promise.resolve(false);
    session.updatedAt = new Date().toISOString();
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

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && session && session.status === "playing") save();
  });

  return { start, recordMonth, decision, marginCall, finish, save, monthKey, current: () => session };
})();
