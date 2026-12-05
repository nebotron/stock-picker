"use strict";
// Runs the history-wide random-player sweep off the main thread.
importScripts("sim.js");

let DATA = null;
self.onmessage = (e) => {
  const msg = e.data;
  if (msg.type === "data") { DATA = msg.data; return; }
  if (msg.type === "sweep") {
    const r = Sim.sweep(DATA, msg.settings, msg.years, msg.m, (f) => self.postMessage({ type: "progress", id: msg.id, f }));
    self.postMessage({ type: "done", id: msg.id, ...r }, [r.dca.buffer, r.rand.buffer]);
  }
};
