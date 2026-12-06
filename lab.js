"use strict";
/* Strategy Lab: mean outcomes of a few fixed strategies over every historical start month. */

const Lab = (() => {
  const HORIZONS = [120, 240, 360, 480];   // game lengths in months
  let rendered = false;

  function render() {
    if (rendered) return;
    rendered = true;
    const ctx = GAME_CTX;
    const [base, ...rest] = Sim.STRATEGIES;
    const results = Sim.STRATEGIES.map(() => []);
    for (const n of HORIZONS) {
      const starts = ctx.n - n + 1;
      const sums = Sim.STRATEGIES.map(() => ({ value: 0, rel: 0 }));
      for (let s = 0; s < starts; s++) {
        const b = Sim.runTarget(ctx, s, n, base);
        sums[0].value += b;
        rest.forEach((st, j) => {
          const v = Sim.runTarget(ctx, s, n, st);
          sums[j + 1].value += v;
          sums[j + 1].rel += v / b - 1;
        });
      }
      sums.forEach((t, j) => results[j].push({ value: t.value / starts, rel: t.rel / starts, starts }));
    }

    const head = el("tr");
    head.append(el("th", null, "Strategy"));
    HORIZONS.forEach((n, h) => {
      const th = el("th", null, `${n} months`);
      th.append(el("div", "th-sub", `${fmtMoney(n).replace(".00", "")} put in · ${results[0][h].starts.toLocaleString()} starts`));
      head.append(th);
    });
    $("lab-head").append(head);

    Sim.STRATEGIES.forEach((st, j) => {
      const tr = el("tr");
      const name = el("td");
      name.append(el("div", "strat-name", st.name), el("div", "strat-desc", st.describe));
      tr.append(name);
      for (const r of results[j]) {
        const td = el("td");
        td.append(el("div", "cell-main", fmtMoney(r.value)));
        td.append(j === 0 ? el("div", "cell-sub", "baseline")
          : el("div", "cell-sub " + (r.rel >= 0 ? "up" : "down"), fmtPct(r.rel) + " vs. each dollar"));
        tr.append(td);
      }
      $("lab-table").append(tr);
    });
  }

  return { show: () => requestAnimationFrame(render) };
})();
