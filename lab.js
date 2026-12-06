"use strict";
/* Strategy Lab: mean outcomes of a few fixed strategies over every historical start month. */

const Lab = (() => {
  const MONTHS = 360;                      // 30-year horizon
  let rendered = false;

  function render() {
    if (rendered) return;
    rendered = true;
    const ctx = GAME_CTX;
    const starts = ctx.n - MONTHS + 1;
    const head = el("tr");
    head.append(el("th", null, "Strategy"));
    const th = el("th", null, "Annualized return");
    th.append(el("div", "th-sub", `time-weighted · ${MONTHS} months · mean of ${starts.toLocaleString()} starts`));
    head.append(th);
    $("lab-head").append(head);

    for (const st of Sim.STRATEGIES) {
      let sum = 0;
      for (let s = 0; s < starts; s++) sum += Sim.runTarget(ctx, s, MONTHS, st).annualReturn;
      const tr = el("tr");
      const name = el("td");
      name.append(el("div", "strat-name", st.name), el("div", "strat-desc", st.describe));
      const td = el("td");
      td.append(el("div", "cell-main", (sum / starts * 100).toFixed(2) + "% a year"));
      tr.append(name, td);
      $("lab-table").append(tr);
    }
  }

  return { show: () => requestAnimationFrame(render) };
})();
