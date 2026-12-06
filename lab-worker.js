"use strict";
/*
 * Strategy Lab worker (a module worker): runs the player's Python strategy (Pyodide) off the main
 * thread. sim.js and lab-py.js are plain scripts that attach Sim and LabPy to globalThis.
 */
import "./sim.js";
import "./lab-py.js";

let ready = null;   // Promise<{ py, ctx }>

function init() {
  if (!ready) ready = (async () => {
    const { loadPyodide } = await import(LabPy.PYODIDE_URL + "pyodide.mjs");
    const [py, data] = await Promise.all([
      loadPyodide({ indexURL: LabPy.PYODIDE_URL }),
      fetch("data/sp500.json").then((r) => r.json()),
    ]);
    const ctx = Sim.prepare(data);
    LabPy.installData(py, data, ctx);
    let printed = 0;
    py.setStdout({ batched: (line) => { if (printed++ < 500) postMessage({ type: "print", line }); } });
    py.setStderr({ batched: (line) => postMessage({ type: "print", line }) });
    py.resetPrinted = () => { printed = 0; };
    return { py, ctx };
  })();
  return ready;
}

self.onmessage = async (ev) => {
  const msg = ev.data;
  let env;
  try {
    env = await init();
  } catch (e) {
    ready = null;                  // let the next message try again
    postMessage({ type: "error", loading: true, error: "Couldn't load Python (Pyodide): " + ((e && e.message) || e) });
    return;
  }
  postMessage({ type: "ready" });
  if (msg.type !== "run") return;
  const { py, ctx } = env;
  try {
    py.resetPrinted();
    const t0 = performance.now();
    const r = LabPy.run(py, ctx, msg.code, msg.months, (f) => postMessage({ type: "progress", f }));
    postMessage({ type: "done", name: r.name, returns: r.returns, values: r.values, bankrupt: r.bankrupt,
      start: r.start, ms: performance.now() - t0 }, [r.returns.buffer, r.values.buffer]);
  } catch (e) {
    postMessage({ type: "error", error: LabPy.cleanError(e), where: e && e.where });
  }
};
