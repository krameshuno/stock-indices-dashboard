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

  // The previous close to compare with: the live feed's own, or the row before the latest.
  function previousClose(s) {
    const g = groups[s];
    const last = g[g.length - 1];
    if (live[s] && live[s].date === last.date) return live[s].previousClose;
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

  const histChart = new Chart(document.getElementById("history-chart"), {
    type: "line",
    data: { datasets: [] },
    options: {
      responsive: true, maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      plugins: { legend: { labels: { color: "#e6edf3" } } },
      scales: {
        x: { ticks: { color: "#8b949e", maxTicksLimit: 10 }, grid: { color: "#21262d" } },
        y: { ticks: { color: "#8b949e" }, grid: { color: "#21262d" } }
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
          x: { ticks: { color: "#8b949e", maxRotation: 45, minRotation: 30 }, grid: { display: false } },
          y: { ticks: { color: "#8b949e", callback: v => v + "%" }, grid: { color: "#21262d" } }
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
      }
      const time = new Date(checkedAt).toLocaleString("en-US",
        { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
      const sources = [...new Set(quotes.map(q => q.source))].join(" and ");
      status.className = "live on";
      status.textContent = `Latest prices checked ${time} · ${sources}`;
    } catch (error) {
      status.className = "live";
      status.textContent = "Live prices are unavailable right now. Showing the last prices loaded.";
    }
  }

  if (LIVE_QUOTES_URL) {
    updateLive();
    setInterval(updateLive, 60000);
    document.addEventListener("visibilitychange", updateLive);
  }
})();
