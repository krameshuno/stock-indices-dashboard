// Static dashboard logic: loads data/indices.csv, builds cards, tables and charts.
(async function () {
  const CSV_URL = "data/indices.csv";
  const COLORS = ["#58a6ff", "#3fb950", "#f78166", "#d2a8ff", "#ffa657",
                  "#79c0ff", "#7ee787", "#ff7b72"];

  function parseCSV(text) {
    const lines = text.trim().split("\n");
    const header = lines[0].split(",");
    return lines.slice(1).map(line => {
      const cells = line.split(",");
      const row = {};
      header.forEach((h, i) => { row[h] = cells[i]; });
      return row;
    }).filter(r => r.date && r.close)
      .map(r => ({
        date: r.date, symbol: r.symbol, name: r.name, region: r.region,
        currency: r.currency, close: parseFloat(r.close)
      }));
  }

  function fmt(n, digits = 2) {
    return n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  }

  const raw = await (await fetch(CSV_URL)).text();
  const data = parseCSV(raw);

  // Group by symbol, keep chronological order.
  const groups = {};
  data.forEach(r => { (groups[r.symbol] = groups[r.symbol] || []).push(r); });
  Object.values(groups).forEach(g => g.sort((a, b) => a.date.localeCompare(b.date)));

  const symbols = Object.keys(groups).sort();
  const latest = symbols.map(s => groups[s][groups[s].length - 1]);
  let lastDate = latest.map(r => r.date).sort().pop();
  document.getElementById("last-date").textContent = lastDate;

  // Live quotes by symbol, filled in by the live price loop at the end.
  const live = {};

  // Compare with the saved daily history. Yahoo's own previous close is sometimes wrong.
  function previousClose(s) {
    const g = groups[s];
    const last = g[g.length - 1];
    return g.length > 1 ? g[g.length - 2].close : last.close;
  }

  function asOf(s, date) {
    if (!live[s] || live[s].date !== date) return date;
    return new Date(live[s].time).toLocaleString("en-US",
      { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  }

  // ---------- Cards ----------
  function renderCards() {
    const cards = document.getElementById("cards");
    cards.innerHTML = "";
    symbols.forEach(s => {
      const g = groups[s];
      const last = g[g.length - 1];
      const prev = previousClose(s);
      const pct = prev ? 100 * (last.close - prev) / prev : 0;
      const cls = pct >= 0 ? "up" : "down";
      const card = document.createElement("div");
      card.className = "card";
      card.innerHTML = `<div class="name">${last.name}</div>
        <div class="value">${fmt(last.close)}</div>
        <div class="delta ${cls}">${pct >= 0 ? "▲" : "▼"} ${fmt(Math.abs(pct))}%</div>
        <div class="meta">${last.region} · ${asOf(s, last.date)}</div>`;
      cards.appendChild(card);
    });
  }
  renderCards();

  // ---------- Tabs ----------
  document.querySelectorAll("#tabs button").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#tabs button").forEach(b => b.classList.remove("active"));
      document.querySelectorAll(".tab").forEach(t => t.classList.remove("active"));
      btn.classList.add("active");
      document.getElementById(btn.dataset.tab).classList.add("active");
      if (btn.dataset.tab === "bearbull") renderBearBull();   // draw the chart once it has a size
    });
  });

  // ---------- Overview table ----------
  function renderOverview() {
    document.querySelector("#overview-table tbody").innerHTML = symbols.map(s => {
      const g = groups[s];
      const last = g[g.length - 1];
      const prev = previousClose(s);
      const chg = last.close - prev;
      const pct = prev ? 100 * chg / prev : 0;
      const cls = pct >= 0 ? "up" : "down";
      return `<tr>
        <td>${last.name}</td><td>${last.region}</td>
        <td>${fmt(last.close)}</td><td>${fmt(prev)}</td>
        <td class="${cls}">${chg >= 0 ? "+" : ""}${fmt(chg)}</td>
        <td class="${cls}">${pct >= 0 ? "+" : ""}${fmt(pct)}%</td>
        <td>${asOf(s, last.date)}</td></tr>`;
    }).join("");
  }
  renderOverview();

  // ---------- History chart ----------
  const histSelect = document.getElementById("hist-index");
  symbols.forEach(s => {
    const opt = document.createElement("option");
    opt.value = s;
    opt.textContent = groups[s][groups[s].length - 1].name;
    if (s === symbols[0]) opt.selected = true;
    histSelect.appendChild(opt);
  });

  function chartPalette() {
    const t = document.documentElement.dataset.theme;
    const isLight = t === "light" || t === "frost";
    return isLight
      ? { text: "#1f2328", muted: "#59636e", grid: "rgba(15,23,42,0.10)" }
      : { text: "#e6edf3", muted: "#a0a8b8", grid: "rgba(255,255,255,0.09)" };
  }

  const histChart = new Chart(document.getElementById("history-chart"), {
    type: "line",
    data: { datasets: [] },
    options: {
      responsive: true, maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      plugins: { legend: { labels: { color: chartPalette().text } } },
      scales: {
        x: { ticks: { color: chartPalette().muted, maxTicksLimit: 10 }, grid: { color: chartPalette().grid } },
        y: { ticks: { color: chartPalette().muted }, grid: { color: chartPalette().grid } }
      }
    }
  });

  function renderHistory() {
    const picked = [...histSelect.selectedOptions].map(o => o.value);
    const range = document.getElementById("hist-range").value;
    const cutoff = range === "max" || range === "ytd"
      ? null : new Date(Date.now() - range * 86400000).toISOString().slice(0, 10);
    histChart.data.datasets = picked.map((s, i) => {
      let rows = groups[s];
      if (range === "ytd") {
        const year = lastDate.slice(0, 4);
        rows = rows.filter(r => r.date.startsWith(year));
      } else if (cutoff) {
        rows = rows.filter(r => r.date >= cutoff);
      }
      return {
        label: rows[rows.length - 1].name,
        data: rows.map(r => ({ x: r.date, y: r.close })),
        borderColor: COLORS[i % COLORS.length],
        backgroundColor: COLORS[i % COLORS.length],
        borderWidth: 2, pointRadius: 0, tension: 0.1
      };
    });
    // Markets close on different holidays, so give the axis every date in order.
    histChart.data.labels = [...new Set(histChart.data.datasets.flatMap(d => d.data.map(p => p.x)))].sort();
    histChart.update();
  }
  histSelect.addEventListener("change", renderHistory);
  document.getElementById("hist-range").addEventListener("change", renderHistory);
  renderHistory();

  // ---------- Changes tab ----------
  function closeBefore(g, when) {
    const earlier = g.filter(r => r.date <= when);
    return earlier.length ? earlier[earlier.length - 1].close : g[0].close;
  }

  function renderChanges() {
    const look = document.getElementById("lookback").value;
    const body = document.querySelector("#changes-table tbody");
    const rows = symbols.map(s => {
      const g = groups[s];
      const last = g[g.length - 1];
      let base;
      if (look === "ytd") {
        const year = lastDate.slice(0, 4);
        const ytd = g.filter(r => r.date.startsWith(year));
        base = ytd.length ? ytd[0].close : g[0].close;
      } else if (look === "1") {
        base = previousClose(s);
      } else {
        const when = new Date(Date.now() - Number(look) * 86400000).toISOString().slice(0, 10);
        base = closeBefore(g, when);
      }
      const pct = base ? 100 * (last.close - base) / base : 0;
      return { name: last.name, region: last.region, close: last.close, base, pct };
    }).sort((a, b) => b.pct - a.pct);

    body.innerHTML = rows.map(r => {
      const cls = r.pct >= 0 ? "up" : "down";
      return `<tr><td>${r.name}</td><td>${r.region}</td>
        <td>${fmt(r.close)}</td><td>${fmt(r.base)}</td>
        <td class="${cls}">${r.pct >= 0 ? "+" : ""}${fmt(r.pct)}%</td></tr>`;
    }).join("");

    window.changesChart && window.changesChart.destroy();
    window.changesChart = new Chart(document.getElementById("changes-chart"), {
      type: "bar",
      data: {
        labels: rows.map(r => r.name),
        datasets: [{
          label: "Change %",
          data: rows.map(r => r.pct),
          backgroundColor: rows.map(r => r.pct >= 0 ? "#3fb950" : "#f85149")
        }]
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          x: { ticks: { color: chartPalette().muted, maxRotation: 45, minRotation: 30 }, grid: { display: false } },
          y: { ticks: { color: chartPalette().muted, callback: v => v + "%" }, grid: { color: chartPalette().grid } }
        }
      }
    });
  }
  document.getElementById("lookback").addEventListener("change", renderChanges);
  renderChanges();

  // ---------- Biggest daily moves ----------
  function renderMoves() {
    const since = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
    const moves = [];
    symbols.forEach(s => {
      const g = groups[s].filter(r => r.date >= since);
      for (let i = 1; i < g.length; i++) {
        const pct = 100 * (g[i].close - g[i - 1].close) / g[i - 1].close;
        moves.push({ date: g[i].date, name: g[i].name, close: g[i].close, pct });
      }
    });
    moves.sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct));
    const movesBody = document.querySelector("#moves-table tbody");
    movesBody.innerHTML = moves.slice(0, 20).map(m => {
      const cls = m.pct >= 0 ? "up" : "down";
      return `<tr><td>${m.date}</td><td>${m.name}</td>
        <td>${fmt(m.close)}</td>
        <td class="${cls}">${m.pct >= 0 ? "+" : ""}${fmt(m.pct)}%</td></tr>`;
    }).join("");
  }
  renderMoves();


  // ---------- Bull or bear ----------
  // Walk the closes with the 20% rule: a bull run keeps its highest close; a close 20% or more below
  // it starts a bear market. A bear market keeps its lowest close; a close 20% or more above that
  // starts a new bull market.
  function marketState(g) {
    const rows = g.filter(r => r.close > 0);
    let state = "bull", peak = rows[0], trough = rows[0], since = rows[0].date;
    rows.forEach(r => {
      if (state === "bull") {
        if (r.close > peak.close) peak = r;
        if (r.close <= 0.8 * peak.close) { state = "bear"; trough = r; since = r.date; }
      } else {
        if (r.close < trough.close) trough = r;
        if (r.close >= 1.2 * trough.close) { state = "bull"; peak = r; since = r.date; }
      }
    });
    const last = rows[rows.length - 1];
    const below = 100 * (last.close / peak.close - 1);
    const bearLine = 0.8 * peak.close;
    return {
      state, since, last, peak, trough, below, bearLine,
      fallPct: state === "bull" ? 100 * (1 - bearLine / last.close) : 0,
      fallPts: state === "bull" ? last.close - bearLine : 0,
      bullLine: 1.2 * trough.close,
      risePct: state === "bear" ? 100 * (1.2 * trough.close / last.close - 1) : 0,
      label: state === "bear" ? "Bear" : below <= -10 ? "Bull (correction)" : "Bull"
    };
  }

  const dashLine = {
    id: "dashLine",
    afterDatasetsDraw(chart, args, opts) {
      const x = chart.scales.x, y = chart.scales.y, px = x.getPixelForValue(opts.at), c = chart.ctx;
      const cp = chartPalette();
      c.save(); c.setLineDash([6, 4]); c.strokeStyle = cp.text; c.lineWidth = 1.5;
      c.beginPath(); c.moveTo(px, y.top); c.lineTo(px, y.bottom); c.stroke();
      c.setLineDash([]); c.fillStyle = cp.text; c.font = "12px sans-serif"; c.textAlign = "right";
      c.fillText("Bear line −20%", px - 4, y.top + 12); c.restore();
    }
  };

  function renderBearBull() {
    const st = symbols.map(s => ({ s, ...marketState(groups[s]) }));
    const color = r => r.state === "bear" ? "#f85149" : r.below <= -10 ? "#ffa657" : "#3fb950";
    document.getElementById("bb-cards").innerHTML = st.map(r => `<div class="card">
        <div class="name">${r.last.name}</div>
        <div class="value" style="color:${color(r)}">${r.label}</div>
        <div class="delta">${r.state === "bull"
          ? `Bear if it falls ${fmt(r.fallPct, 1)}% more`
          : `Needs +${fmt(r.risePct, 1)}% to return to bull`}</div>
        <div class="meta">${fmt(r.below, 1)}% below its high of ${fmt(r.peak.close)} (${r.peak.date})</div>
      </div>`).join("");
    document.querySelector("#bb-table tbody").innerHTML = st.map(r => `<tr>
        <td>${r.last.name}</td><td style="color:${color(r)};font-weight:600">${r.label}</td>
        <td class="nw">${r.since}</td><td>${fmt(r.last.close)}</td>
        <td>${fmt(r.peak.close)}<br><span class="muted nw">${r.peak.date}</span></td>
        <td class="down">${fmt(r.below, 1)}%</td>
        <td>${r.state === "bull"
          ? `<b>${fmt(r.fallPct, 1)}%</b> (${fmt(r.fallPts)} pts)<br><span class="muted">to ${fmt(r.bearLine)}</span>`
          : `Already in bear territory<br><span class="muted">bear line ${fmt(r.bearLine)}</span>`}</td>
        <td>${r.state === "bear"
          ? `<b>+${fmt(r.risePct, 1)}%</b> to ${fmt(r.bullLine)}<br><span class="muted">low ${fmt(r.trough.close)} on ${r.trough.date}</span>`
          : "–"}</td></tr>`).join("");
    const sorted = [...st].sort((a, b) => a.below - b.below);
    window.bbChart && window.bbChart.destroy();
    window.bbChart = new Chart(document.getElementById("bb-chart"), {
      type: "bar",
      data: { labels: sorted.map(r => r.last.name),
              datasets: [{ label: "Below the high (%)", data: sorted.map(r => r.below),
                           backgroundColor: sorted.map(color) }] },
      options: {
        indexAxis: "y", responsive: true, maintainAspectRatio: false,
        plugins: { legend: { display: false }, dashLine: { at: -20 },
                   tooltip: { callbacks: { label: c => `${fmt(c.raw, 1)}% below its high` } } },
        scales: {
          x: { min: Math.min(-25, Math.floor(sorted[0].below / 5) * 5 - 5), max: 0,
               ticks: { color: chartPalette().muted, callback: v => v + "%" }, grid: { color: chartPalette().grid } },
          y: { ticks: { color: chartPalette().text }, grid: { display: false } }
        }
      },
      plugins: [dashLine]
    });
  }
  renderBearBull();
  window.addEventListener("themechange", () => {
    const cp = chartPalette();
    histChart.options.plugins.legend.labels.color = cp.text;
    histChart.options.scales.x.ticks.color = cp.muted;
    histChart.options.scales.x.grid.color = cp.grid;
    histChart.options.scales.y.ticks.color = cp.muted;
    histChart.options.scales.y.grid.color = cp.grid;
    histChart.update();
    renderChanges();
    renderBearBull();
  });

  // ---------- Data for the Ask AI chat (chat.js) ----------
  // Everything the page shows, as plain text: latest prices, changes over several periods, bull or bear
  // territory, the biggest recent moves, the last 30 closes and each year's last close.
  window.chatContext = () => {
    const before = (g, date) => { let r = null; for (const x of g) { if (x.date <= date) r = x; else break; } return r; };
    const ago = days => new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
    const pct = (a, b) => (a && b && b.close) ? `${a.close >= b.close ? "+" : ""}${fmt(100 * (a.close / b.close - 1))}%` : "n/a";
    const out = [`Daily history through ${lastDate}; live prices replace the latest close while markets are open.`, ""];
    symbols.forEach(s => {
      const g = groups[s], last = g[g.length - 1], prev = previousClose(s), m = marketState(g);
      const y = last.date.slice(0, 4), year = g.filter(r => r.date >= ago(365));
      const hi = year.reduce((a, r) => r.close > a.close ? r : a, year[0]), lo = year.reduce((a, r) => r.close < a.close ? r : a, year[0]);
      out.push(`=== ${last.name} (${s}) · ${last.region} · ${last.currency || ""}`,
        `Latest ${fmt(last.close)} (${asOf(s, last.date)}); previous close ${fmt(prev)}; day ${last.close >= prev ? "+" : ""}${fmt(last.close - prev)} (${prev ? (last.close >= prev ? "+" : "") + fmt(100 * (last.close / prev - 1)) : "0"}%).`,
        `Change: 1 week ${pct(last, before(g, ago(7)))}, 1 month ${pct(last, before(g, ago(30)))}, 3 months ${pct(last, before(g, ago(91)))}, year to date ${pct(last, before(g, (+y - 1) + "-12-31"))}, 1 year ${pct(last, before(g, ago(365)))}, 5 years ${pct(last, before(g, ago(1826)))}.`,
        `52-week high ${fmt(hi.close)} on ${hi.date}; 52-week low ${fmt(lo.close)} on ${lo.date}.`,
        `Market: ${m.label} since ${m.since}; ${fmt(Math.abs(m.below), 1)}% below its high of ${fmt(m.peak.close)} (${m.peak.date}); ` +
          (m.state === "bull" ? `a fall of ${fmt(m.fallPct, 1)}% more (to ${fmt(m.bearLine)}) would make it a bear market.`
                              : `needs +${fmt(m.risePct, 1)}% (to ${fmt(m.bullLine)}) to return to a bull market; bear-market low ${fmt(m.trough.close)} on ${m.trough.date}.`),
        "Last 30 closes: " + g.slice(-30).map(r => `${r.date} ${fmt(r.close)}`).join("; "),
        "Last close of each year: " + Object.values(g.reduce((a, r) => (a[r.date.slice(0, 4)] = r, a), {})).map(r => `${r.date.slice(0, 4)} ${fmt(r.close)}`).join("; "), "");
    });
    const since = ago(30), moves = [];
    symbols.forEach(s => { const g = groups[s].filter(r => r.date >= since);
      for (let i = 1; i < g.length; i++) moves.push(`${g[i].date} ${g[i].name} ${g[i].close >= g[i - 1].close ? "+" : ""}${fmt(100 * (g[i].close / g[i - 1].close - 1))}%`); });
    moves.sort((a, b) => Math.abs(parseFloat(b.split(" ").pop())) - Math.abs(parseFloat(a.split(" ").pop())));
    out.push("Biggest daily moves in the last 30 days: " + moves.slice(0, 15).join("; "));
    return out.join("\n");
  };

  // ---------- Live prices ----------
  // Reload the Worker's latest prices every minute while the page is visible.
  const status = document.getElementById("live-status");

  function applyLive(quotes) {
    let changed = false;
    quotes.forEach(q => {
      const g = groups[q.symbol];
      if (!g) return;
      const last = g[g.length - 1];
      if (q.date < last.date) return; // the saved data is newer
      if (live[q.symbol] && live[q.symbol].time === q.time && live[q.symbol].last === q.last) return;
      live[q.symbol] = q;
      if (q.date === last.date) last.close = q.last;
      else g.push({ ...last, date: q.date, close: q.last });
      changed = true;
    });
    return changed;
  }

  async function updateLive() {
    if (document.hidden) return;
    status.hidden = false;
    try {
      const response = await fetch(LIVE_QUOTES_URL, { cache: "no-store" });
      if (!response.ok) throw new Error(response.status);
      const { quotes, checkedAt } = await response.json();
      if (applyLive(quotes)) {
        lastDate = symbols.map(s => groups[s][groups[s].length - 1].date).sort().pop();
        document.getElementById("last-date").textContent = lastDate;
        renderCards();
        renderOverview();
        renderHistory();
        renderChanges();
        renderMoves();
        renderBearBull();
      }
      const time = new Date(checkedAt).toLocaleString("en-US",
        { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" });
      const sources = [...new Set(quotes.map(q => q.source))].join(" and ");
      status.className = "live on";
      status.textContent = `Latest prices checked ${time} · updates every 10 seconds · ${sources}`;
    } catch (error) {
      status.className = "live";
      status.textContent = "Live prices are unavailable right now. Showing the last prices loaded.";
    }
  }

  if (LIVE_QUOTES_URL) {
    updateLive();
    setInterval(updateLive, 10000);   // the Worker shares one answer per 10 seconds between all visitors
    document.addEventListener("visibilitychange", updateLive);
  }
})();
