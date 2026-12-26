// Live prices for the Stock Indices Dashboard.
//
// GET /quotes runs refresh() when Cloudflare has no copy younger than 10 seconds (5 minutes on weekends):
// the S&P 500 comes from the Public.com API (with Yahoo as its backup), and everything else from the Yahoo
// Finance chart API. Cloudflare's cache shares each answer between all visitors, so the price sources are
// asked at most about once every 10 seconds per Cloudflare location, however many people are watching.
// KV keeps a backup copy (saved at most every 30 minutes) for any index whose source fails; nothing runs
// on a schedule. The API secret never leaves the Worker.
//
// Required binding: QUOTES (KV namespace)
// Required secret:  PUBLIC_API_SECRET (without it, every index uses Yahoo)

const PUBLIC_API = "https://api.public.com";
const YAHOO_API = "https://query1.finance.yahoo.com/v8/finance/chart/";
const KEY = "latest";
const SAVE_EVERY_MS = 30 * 60 * 1000;

// How long Cloudflare may reuse an answer: 10 seconds on weekdays, 5 minutes on weekends (UTC), when no
// index trades and the prices cannot change.
function freshSeconds(now = new Date()) {
  const day = now.getUTCDay();
  return day === 0 || day === 6 ? 300 : 10;
}
const TOKEN_MINUTES = 15;

// publicSymbols lists the names to try on Public.com, in order. Public.com answers 400
// for the Dow (DJI) and the Nasdaq Composite (COMP, IXIC), so those use Yahoo.
const INDICES = [
  { symbol: "^GSPC", timeZone: "America/New_York", publicSymbols: ["SPX"] },
  { symbol: "^DJI", timeZone: "America/New_York" },
  { symbol: "^IXIC", timeZone: "America/New_York" },
  { symbol: "^STOXX50E", timeZone: "Europe/Berlin" },
  { symbol: "^FTSE", timeZone: "Europe/London" },
  { symbol: "^GDAXI", timeZone: "Europe/Berlin" },
  { symbol: "^N225", timeZone: "Asia/Tokyo" },
  { symbol: "^HSI", timeZone: "Asia/Hong_Kong" },
];

const ALLOWED_ORIGINS = ["https://world-stock-indices.web.app", "https://krameshuno.github.io"];

// Kept in memory only, and lost whenever Cloudflare recycles the Worker.
let session = null; // { token, accountId, expires }

async function requestJson(label, url, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error(`${label} returned ${response.status}`);
  return response.json();
}

function localDate(isoTime, timeZone) {
  // en-CA formats dates as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date(isoTime));
}

function buildQuote(index, last, time, source) {
  const price = Number(last);
  if (!time || !(price > 0) || Number.isNaN(new Date(time).getTime())) {
    throw new Error(`${source} sent an incomplete quote`);
  }
  return {
    symbol: index.symbol,
    last: price,
    time: new Date(time).toISOString(),
    date: localDate(time, index.timeZone),
    source,
  };
}

async function openSession(env) {
  if (session && session.expires > Date.now()) return session;
  const { accessToken } = await requestJson(
    "Public.com sign-in", `${PUBLIC_API}/userapiauthservice/personal/access-tokens`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ validityInMinutes: TOKEN_MINUTES, secret: env.PUBLIC_API_SECRET.trim() }),
    });
  if (!accessToken) throw new Error("Public.com sign-in sent no token");
  const { accounts } = await requestJson(
    "Public.com accounts", `${PUBLIC_API}/userapigateway/trading/account`,
    { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!accounts?.length) throw new Error("Public.com listed no accounts");
  session = {
    token: accessToken,
    accountId: accounts[0].accountId,
    expires: Date.now() + (TOKEN_MINUTES - 2) * 60000,
  };
  return session;
}

async function publicQuote(index, { token, accountId }) {
  let lastError;
  // One request per symbol, because one unknown symbol fails the whole request.
  for (const symbol of index.publicSymbols) {
    try {
      const data = await requestJson(
        `Public.com ${symbol}`,
        `${PUBLIC_API}/userapigateway/marketdata/${encodeURIComponent(accountId)}/quotes`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ instruments: [{ symbol, type: "INDEX" }] }),
        });
      const quote = data.quotes?.[0];
      if (quote?.outcome !== "SUCCESS") throw new Error(`Public.com ${symbol} has no quote`);
      return buildQuote(index, quote.last, quote.lastTimestamp, "Public.com");
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

async function yahooQuote(index) {
  const data = await requestJson(
    `Yahoo ${index.symbol}`,
    `${YAHOO_API}${encodeURIComponent(index.symbol)}?range=1d&interval=1d`,
    { headers: { "User-Agent": "Mozilla/5.0 (compatible; stock-indices-dashboard/1.0)" } });
  const meta = data.chart?.result?.[0]?.meta;
  if (!meta?.regularMarketTime) throw new Error(`Yahoo ${index.symbol} has no quote`);
  return buildQuote(index, meta.regularMarketPrice, meta.regularMarketTime * 1000, "Yahoo Finance");
}

async function refresh(env, ctx) {
  const notes = [];
  let publicSession = null;
  // After Public.com refuses the sign-in (a removed or wrong key), don't try again for 6 hours; the
  // pause is kept in Cloudflare's cache so every request at that location shares it.
  const pauseKey = new Request("https://quotes.cache/public-paused");
  const paused = typeof caches !== "undefined" && await caches.default.match(pauseKey);
  if (env.PUBLIC_API_SECRET && paused) {
    notes.push("Public.com sign-in was refused recently, so every index uses Yahoo for now");
  } else if (env.PUBLIC_API_SECRET) {
    try {
      publicSession = await openSession(env);
    } catch (error) {
      notes.push(error.message);
      if (/returned 40[13]/.test(error.message) && typeof caches !== "undefined") {
        const pause = caches.default.put(pauseKey, new Response("1", { headers: { "Cache-Control": "public, max-age=21600" } }));
        if (ctx) ctx.waitUntil(pause); else await pause;
      }
    }
  } else {
    notes.push("PUBLIC_API_SECRET is not set, so every index uses Yahoo");
  }

  const results = await Promise.all(INDICES.map(async index => {
    if (publicSession && index.publicSymbols) {
      try {
        return await publicQuote(index, publicSession);
      } catch (error) {
        notes.push(`${index.symbol}: ${error.message}; using Yahoo`);
        if (/returned 401/.test(error.message)) session = null; // sign in again next time
      }
    }
    try {
      return await yahooQuote(index);
    } catch (error) {
      notes.push(`${index.symbol}: ${error.message}; keeping the last saved price`);
      return null;
    }
  }));

  // Keep the earlier quote (with its own time) for any index that failed.
  const previous = await env.QUOTES.get(KEY, "json");
  const saved = Object.fromEntries((previous?.quotes ?? []).map(q => [q.symbol, q]));
  const quotes = INDICES.map((index, i) => results[i] ?? saved[index.symbol]).filter(Boolean);
  const document = { checkedAt: new Date().toISOString(), quotes, notes };
  // KV's free plan allows 1,000 saves a day; the backup copy is saved at most once every 30 minutes (48 a day).
  const age = previous?.savedAt ? Date.now() - Date.parse(previous.savedAt) : Infinity;
  if (age >= SAVE_EVERY_MS && quotes.length) {
    const save = env.QUOTES.put(KEY, JSON.stringify({ ...document, savedAt: document.checkedAt }));
    if (ctx) ctx.waitUntil(save); else await save;
  }
  return document;
}

export default {
  async fetch(request, env, ctx) {
    const headers = { "Content-Type": "application/json", "Cache-Control": "no-store", Vary: "Origin" };
    const origin = request.headers.get("Origin");
    if (ALLOWED_ORIGINS.includes(origin)) headers["Access-Control-Allow-Origin"] = origin;
    const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers });

    if (request.method !== "GET") return reply({ error: "Use GET" }, 405);
    if (new URL(request.url).pathname !== "/quotes") return reply({ error: "Try /quotes" }, 404);

    const cache = caches.default, key = new Request("https://quotes.cache/latest");
    const hit = await cache.match(key);
    if (hit) return new Response(hit.body, { headers });
    try {
      const document = await refresh(env, ctx);
      if (!document.quotes.length) throw new Error("No prices yet");
      const body = JSON.stringify(document);
      ctx.waitUntil(cache.put(key, new Response(body, { headers: { "Cache-Control": `public, max-age=${freshSeconds()}` } })));
      return new Response(body, { headers });
    } catch (error) {
      const saved = await env.QUOTES.get(KEY, "json");     // the backup copy, if the sources failed outright
      return saved ? reply(saved) : reply({ error: "No prices saved yet" }, 503);
    }
  },
};
