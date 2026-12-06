#!/usr/bin/env node
/*
 * Reconstruct a saved game session from its settings and decisions, and check it against the
 * trace and result saved with it.
 *
 * Usage:
 *   node scripts/replay_session.js session.json          # a session exported from Firebase
 *   node scripts/replay_session.js session.json --months # also print every month
 *
 * Sessions live in the Realtime Database at stockPickerGame/sessions/<id>. Reads need auth, e.g.
 *   curl "https://inaturalist-9001d-default-rtdb.firebaseio.com/stockPickerGame/sessions/<id>.json?auth=$TOKEN"
 */
"use strict";
const fs = require("fs");
const path = require("path");
require(path.join(__dirname, "..", "sim.js"));
const Sim = globalThis.Sim;
const DATA = require(path.join(__dirname, "..", "data", "sp500.json"));

const file = process.argv[2];
if (!file) { console.error("usage: node scripts/replay_session.js session.json [--months]"); process.exit(1); }
const session = JSON.parse(fs.readFileSync(file, "utf8"));
const st = session.settings;
if (DATA.start !== st.data.start) throw new Error(`data starts ${DATA.start}, session used ${st.data.start}`);

// Income grows with inflation from schema v4 on (older: a flat $1); from v5 a month's rate is
// annual / 12 (older: (1 + annual)^(1/12)).
const ctx = Sim.prepare(DATA, { inflation: st.incomeGrowth === "cpi", rates: st.monthlyRate === "apr" ? "apr" : "apy" });
// Months played: from the result, or (for an unfinished session) one past the last decision.
const months = (session.result && session.result.monthsPlayed) || st.months || (session.decisions || []).length + 1;
const decisions = Array.from({ length: months }, (_, m) => (session.decisions || [])[m] ?? 0);
const r = Sim.playGame(ctx, st.startIndex, months, decisions);

let maxDiff = 0;
const saved = session.trace && session.trace.netWorth ? session.trace.netWorth : [];
r.trace.forEach((t, m) => { if (saved[m] != null) maxDiff = Math.max(maxDiff, Math.abs(saved[m] - t.value)); });

if (process.argv.includes("--months")) {
  console.log("month  price      cash       stock      netWorth   decision");
  for (const t of r.trace) {
    console.log([t.m, t.price.toFixed(2), t.cash.toFixed(2), t.stock.toFixed(2), t.value.toFixed(2), decisions[t.m] ?? ""]
      .map((v) => String(v).padEnd(10)).join(" "));
  }
}
console.log(`session ${session.id} (${session.status}), start ${st.startMonth}, ${months} months`);
console.log(`replayed net worth ${r.final.toFixed(4)}${r.bankrupt ? " (bankrupt)" : ""}, ` +
  `saved ${session.result ? session.result.netWorth : "n/a"}; max monthly difference vs. saved trace ${maxDiff.toExponential(2)}`);
console.log(`margin calls ${r.marginCalls.length}, loan interest paid ${r.interestPaid.toFixed(4)}`);
