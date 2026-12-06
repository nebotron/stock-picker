"use strict";
/*
 * Strategy Lab worker (module): simulates random players for every start month, the same random
 * players as the game (Sim.crowd: each month a random decision between selling everything and
 * the 1.5x maximum), and returns their final portfolio values, sorted within each start.
 */
import "./sim.js";

self.onmessage = async (ev) => {
  const { months, players } = ev.data;
  const data = await fetch("data/sp500.json").then((r) => r.json());
  const ctx = Sim.prepare(data);
  const starts = ctx.n - months + 1;
  const finals = new Float64Array(starts * players);
  for (let s = 0; s < starts; s++) {
    const crowd = Sim.crowd(ctx, s, months, players, 1000 + s);   // fixed seed per start
    for (let k = 0; k < months; k++) crowd.step(k);
    const block = finals.subarray(s * players, (s + 1) * players);
    block.set(crowd.values);
    block.sort();
    if (s % 50 === 0) postMessage({ type: "progress", f: s / starts });
  }
  postMessage({ type: "done", finals, players }, [finals.buffer]);
};
