#!/usr/bin/env node
/*
 * Table of every saved game session: when it started, the client (player id and browser), how far
 * it got, and the player's portfolio value compared with two strategies on the same months:
 * investing every $1 (100% invested, no debt) and always 150% leveraged.
 *
 * Each session is replayed from its start month and decisions with the current data and rates
 * (sim.js), so all rows are compared on the same footing, including sessions saved before a
 * rates change.
 *
 * Usage:
 *   FIREBASE_DB_SECRET=... node scripts/sessions_table.js           # fetch from Firebase
 *   node scripts/sessions_table.js --file sessions.json              # or use an export
 *   ... --csv out.csv                                                # also write a CSV
 */
"use strict";
const fs = require("fs");
const path = require("path");
require(path.join(__dirname, "..", "sim.js"));
const Sim = globalThis.Sim;
const DATA = require(path.join(__dirname, "..", "data", "sp500.json"));
const URL = "https://inaturalist-9001d-default-rtdb.firebaseio.com/stockPickerGame/sessions.json";

const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };

async function load() {
  if (arg("--file")) return JSON.parse(fs.readFileSync(arg("--file"), "utf8"));
  const secret = process.env.FIREBASE_DB_SECRET;
  if (!secret) { console.error("Set FIREBASE_DB_SECRET (reads are not public) or pass --file sessions.json"); process.exit(1); }
  const res = await fetch(`${URL}?auth=${encodeURIComponent(secret)}`);
  if (!res.ok) throw new Error(`Firebase: HTTP ${res.status}`);
  return (await res.json()) || {};
}

/** Index of a "YYYY-MM" month in the current data set (sessions may predate a data change). */
function monthIndex(key) {
  const [y0, m0] = DATA.start.split("-").map(Number);
  const [y, m] = key.split("-").map(Number);
  return (y - y0) * 12 + (m - m0);
}

function clientLabel(s) {
  const c = s.client || {};
  if (c.label) return c.label;
  const ua = c.userAgent || "";
  const os = /iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "macOS"
    : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "?";
  const br = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /CriOS|Chrome\//.test(ua) ? "Chrome"
    : /Safari\//.test(ua) ? "Safari" : "?";
  return `${br} on ${os}`;
}

(async () => {
  const sessions = await load();
  const ctx = Sim.prepare(DATA);
  const each = Sim.STRATEGIES.find((t) => t.id === "each-dollar");
  const lev = Sim.STRATEGIES.find((t) => t.id === "always-150");

  const rows = [];
  for (const [id, s] of Object.entries(sessions)) {
    const st = s.settings || {};
    const decisions = s.decisions || [];
    const months = (s.result && s.result.monthsPlayed) || decisions.length + 1;
    const start = st.startMonth ? monthIndex(st.startMonth) : st.startIndex;
    const row = {
      started: (s.startedAt || "").replace("T", " ").slice(0, 16), id, player: (s.playerId || "?").slice(0, 10),
      game: s.playerSessionNumber ?? "", client: clientLabel(s), status: s.status || "?",
      startMonth: st.startMonth || "?", months,
    };
    if (start == null || start < 0 || start + months > ctx.n) {
      rows.push({ ...row, note: "outside current data" });
      continue;
    }
    const xs = Array.from({ length: months }, (_, m) => decisions[m] ?? 0);
    const you = Sim.playGame(ctx, start, months, xs);
    const v100 = Sim.runTarget(ctx, start, months, each).value;
    const v150 = Sim.runTarget(ctx, start, months, lev).value;
    rows.push({ ...row, you: you.final, v100, v150, vs100: you.final / v100 - 1, vs150: v150 > 0 ? you.final / v150 - 1 : null,
      note: you.bankrupt ? "bankrupt" : "" });
  }
  rows.sort((a, b) => a.started.localeCompare(b.started));

  const money = (v) => (v == null ? "" : "$" + v.toFixed(2));
  const pct = (v) => (v == null ? "" : (v >= 0 ? "+" : "") + (v * 100).toFixed(1) + "%");
  const cols = [
    ["Started (UTC)", (r) => r.started], ["Player", (r) => r.player], ["Game #", (r) => String(r.game)],
    ["Client", (r) => r.client], ["Status", (r) => r.status], ["Start", (r) => r.startMonth],
    ["Months", (r) => String(r.months)], ["You", (r) => money(r.you)],
    ["100% invested", (r) => money(r.v100)], ["vs 100%", (r) => pct(r.vs100)],
    ["150% leveraged", (r) => money(r.v150)], ["vs 150%", (r) => pct(r.vs150)], ["Note", (r) => r.note || ""],
  ];
  const right = new Set(["Game #", "Months", "You", "100% invested", "vs 100%", "150% leveraged", "vs 150%"]);
  const cells = rows.map((r) => cols.map(([, f]) => f(r)));
  const w = cols.map(([h], j) => Math.max(h.length, ...cells.map((c) => c[j].length)));
  const fmt = (vals) => vals.map((v, j) => (right.has(cols[j][0]) ? v.padStart(w[j]) : v.padEnd(w[j]))).join("  ").trimEnd();
  console.log(fmt(cols.map(([h]) => h)));
  console.log(w.map((n) => "-".repeat(n)).join("  "));
  for (const c of cells) console.log(fmt(c));
  const players = new Set(rows.map((r) => r.player)).size;
  console.log(`\n${rows.length} sessions, ${players} players. Values replayed with current data (${DATA.ratesModel}).`);

  if (arg("--csv")) {
    const q = (v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const csv = [["session", ...cols.map(([h]) => h)].map(q).join(",")]
      .concat(rows.map((r, i) => [r.id, ...cells[i]].map(q).join(",")));
    fs.writeFileSync(arg("--csv"), csv.join("\n") + "\n");
    console.log(`Wrote ${arg("--csv")}`);
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
