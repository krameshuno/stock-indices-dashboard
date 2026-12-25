import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

let worker, loads = 0;

// Runs one scheduled check and returns what it saved.
async function refresh(env) {
  await worker.scheduled({}, env);
  return env.QUOTES.get("latest");
}

const NOW = Date.UTC(2026, 11, 24, 15, 30) / 1000;
let calls, publicReply, yahooFails;

function kv() {
  const store = {};
  return { store, get: async k => (store[k] ? JSON.parse(store[k]) : null), put: async (k, v) => { store[k] = v; } };
}
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(async () => {
  // A fresh copy of the module, so no sign-in carries over between tests.
  worker = (await import(`../src/index.js?load=${++loads}`)).default;
  calls = [];
  yahooFails = new Set();
  publicReply = () => json({ quotes: [{
    outcome: "SUCCESS", last: "101", lastTimestamp: "2026-12-24T15:30:00Z" }] });
  globalThis.fetch = async (url, options = {}) => {
    calls.push(url);
    if (url.includes("access-tokens")) return json({ accessToken: "tok" });
    if (url.endsWith("/trading/account")) return json({ accounts: [{ accountId: "A1" }] });
    if (url.includes("api.public.com")) {
      assert.equal(options.headers.Authorization, "Bearer tok");
      return publicReply(JSON.parse(options.body).instruments[0].symbol);
    }
    const symbol = decodeURIComponent(url.split("/chart/")[1].split("?")[0]);
    if (yahooFails.has(symbol)) return json({}, 429);
    return json({ chart: { result: [{ meta: { regularMarketPrice: 50, regularMarketTime: NOW } }] } });
  };
});

test("the S&P 500 uses Public.com and the rest use Yahoo", async () => {
  const env = { QUOTES: kv(), PUBLIC_API_SECRET: "secret-value" };
  const doc = await refresh(env);
  assert.equal(doc.quotes.length, 8);
  assert.deepEqual(doc.quotes.filter(q => q.source === "Public.com").map(q => q.symbol), ["^GSPC"]);
  assert.deepEqual(doc.notes, []);
  assert.ok(!env.QUOTES.store.latest.includes("secret-value") && !env.QUOTES.store.latest.includes("tok"));
  assert.ok(!env.QUOTES.store.latest.includes("A1"));
});

test("dates follow each exchange's own time zone", async () => {
  const doc = await refresh({ QUOTES: kv() });
  const dates = Object.fromEntries(doc.quotes.map(q => [q.symbol, q.date]));
  assert.equal(dates["^GSPC"], "2026-12-24");
  assert.equal(dates["^N225"], "2026-12-25");
});

test("the session is reused between runs", async () => {
  const env = { QUOTES: kv(), PUBLIC_API_SECRET: "s" };
  await refresh(env); await refresh(env);
  assert.equal(calls.filter(u => u.includes("access-tokens")).length, 1);
});

test("falls back to Yahoo when Public.com has no quote, and says so", async () => {
  publicReply = () => json({}, 400);
  const doc = await refresh({ QUOTES: kv(), PUBLIC_API_SECRET: "s" });
  assert.ok(doc.quotes.every(q => q.source === "Yahoo Finance"));
  assert.equal(doc.notes.length, 1);
});

test("a 401 forces a new sign-in on the next run", async () => {
  const good = publicReply;
  publicReply = () => json({}, 401);
  const env = { QUOTES: kv(), PUBLIC_API_SECRET: "s" };
  await refresh(env);
  publicReply = good;
  const doc = await refresh(env);
  assert.equal(calls.filter(u => u.includes("access-tokens")).length, 2);
  assert.equal(doc.quotes[0].source, "Public.com");
});

test("a failed index keeps its earlier quote", async () => {
  const env = { QUOTES: kv() };
  const first = await refresh(env);
  // Age the save so this check writes even though no price moved
  env.QUOTES.store.latest = JSON.stringify({ ...first, checkedAt: new Date(Date.now() - 31 * 60 * 1000).toISOString() });
  yahooFails.add("^FTSE");
  const second = await refresh(env);
  assert.equal(second.quotes.length, 8);
  assert.deepEqual(second.quotes.find(q => q.symbol === "^FTSE"), first.quotes.find(q => q.symbol === "^FTSE"));
  assert.match(second.notes.join(), /\^FTSE: Yahoo \^FTSE returned 429/);
});

test("fetch serves saved prices, allows only the dashboard origin, and calls no API", async () => {
  const env = { QUOTES: kv() };
  const get = (path, origin) => worker.fetch(new Request(`https://w.dev${path}`, { headers: { Origin: origin } }), env);
  assert.equal((await get("/quotes", "https://krameshuno.github.io")).status, 503);
  await refresh(env);
  calls = [];
  const ok = await get("/quotes", "https://krameshuno.github.io");
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("Access-Control-Allow-Origin"), "https://krameshuno.github.io");
  assert.equal((await get("/quotes", "https://world-stock-indices.web.app")).headers.get("Access-Control-Allow-Origin"), "https://world-stock-indices.web.app");
  assert.equal((await get("/quotes", "https://evil.example")).headers.get("Access-Control-Allow-Origin"), null);
  assert.equal((await get("/", "x")).status, 404);
  assert.equal(calls.length, 0);
});

test("unchanged prices are not saved again within 30 minutes, but are after", async () => {
  const env = { QUOTES: kv() };
  let saves = 0; const put = env.QUOTES.put; env.QUOTES.put = async (k, v) => { saves++; return put(k, v); };
  await refresh(env); await refresh(env);
  assert.equal(saves, 1);
  const doc = JSON.parse(env.QUOTES.store.latest);
  doc.checkedAt = new Date(Date.now() - 31 * 60 * 1000).toISOString();
  env.QUOTES.store.latest = JSON.stringify(doc);
  await refresh(env);
  assert.equal(saves, 2);
});

test("a changed price is saved right away", async () => {
  const env = { QUOTES: kv() };
  let saves = 0; const put = env.QUOTES.put; env.QUOTES.put = async (k, v) => { saves++; return put(k, v); };
  await refresh(env);
  publicReply = () => json({ quotes: [{ outcome: "SUCCESS", last: "102", lastTimestamp: "2026-12-24T15:31:00Z" }] });
  await refresh({ ...env, PUBLIC_API_SECRET: "s" });
  assert.equal(saves, 2);
});
