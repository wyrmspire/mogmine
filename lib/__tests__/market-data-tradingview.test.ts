import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { handleTradingViewWebhook, isAuthorizedTradingView, parseTradingViewBar, type TradingViewWriter } from "../market-data/tradingview.ts";

const payload = {
  confirmed: true, timeframe: "1m", symbol: "MES=F", tickerid: "CME_MINI:MES1!",
  bar_open_ms: Date.parse("2026-11-27T15:30:00.000Z"), bar_open_iso: "2026-11-27T15:30:00.000Z",
  open: 6000, high: 6002, low: 5999.75, close: 6001, volume: 42,
};
const now = payload.bar_open_ms + 60_000;

test("accepts only a strict confirmed one-minute supported candle", () => {
  assert.deepEqual(parseTradingViewBar(payload, now), {
    symbol: "MES=F", timeframe: "1m", ts: payload.bar_open_iso,
    open: 6000, high: 6002, low: 5999.75, close: 6001, volume: 42, source: "tradingview",
  });
  for (const invalid of [
    { ...payload, confirmed: false }, { ...payload, timeframe: "5m" },
    { ...payload, tickerid: "CME_MINI:ES1!" }, { ...payload, bar_open_iso: "2026-11-27T15:31:00.000Z" },
    { ...payload, high: 5999 }, { ...payload, volume: -1 }, { ...payload, close: Number.NaN },
    { ...payload, volume: null }, { ...payload, source: "databento" },
  ]) assert.equal(parseTradingViewBar(invalid, now), null);
  assert.equal(parseTradingViewBar(payload, now - 1), null);
  assert.equal(parseTradingViewBar(payload, now + 16 * 60_000), null);
  assert.equal(parseTradingViewBar({ ...payload, volume: 0, symbol: "MES1!", bar_open_iso: "2026-11-27T15:30:00Z" }, now)?.symbol, "MES=F");
});

test("auth fails closed and compares exact bearer credential", () => {
  assert.equal(isAuthorizedTradingView("Bearer secret", "secret"), true);
  assert.equal(isAuthorizedTradingView("Bearer wrong", "secret"), false);
  assert.equal(isAuthorizedTradingView(null, "secret"), false);
  assert.equal(isAuthorizedTradingView("Bearer secret", " "), false);
});

test("receiver rejects unauthenticated and invalid requests before writing", async () => {
  let writes = 0;
  const writer: TradingViewWriter = { upsertTradingViewBar: async () => { writes += 1; } };
  const unauthorized = await handleTradingViewWebhook(new Request("http://localhost", { method: "POST", body: JSON.stringify(payload) }), () => {
    assert.fail("unauthenticated requests must not open the archive");
  }, "secret", now);
  assert.equal(unauthorized.status, 401);
  const invalid = await handleTradingViewWebhook(new Request("http://localhost", { method: "POST", headers: { authorization: "Bearer secret" }, body: "{}" }), () => writer, "secret", now);
  assert.equal(invalid.status, 400);
  assert.equal(writes, 0);
});

test("retries send the same canonical key and source for idempotent upserts", async () => {
  const rows: unknown[] = [];
  const writer: TradingViewWriter = { upsertTradingViewBar: async (bar) => { rows.push(bar); } };
  const request = (url: string, headers?: HeadersInit) => new Request(url, { method: "POST", headers, body: JSON.stringify(payload) });
  assert.equal((await handleTradingViewWebhook(request("https://localhost/?secret=secret"), () => writer, "secret", now)).status, 200);
  assert.equal((await handleTradingViewWebhook(request("https://localhost", { authorization: "Bearer secret" }), () => writer, "secret", now)).status, 200);
  assert.equal((await handleTradingViewWebhook(request("https://localhost/?secret=secret&secret=secret"), () => writer, "secret", now)).status, 401);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], rows[1]);
});

test("archive migration extends the candle source constraint and preserves higher-ranked writes", () => {
  const migration = (name: string) => readFileSync(new URL(`../../supabase/migrations/${name}`, import.meta.url), "utf8");
  const existing = migration("20261126081228_mogmine_market_source_precedence_and_rolls.sql");
  assert.match(existing, /before update on public\.mogmine_market_candles\s+for each row execute function public\.mogmine_preserve_databento_candle\(\)/);
  const next = migration("20261128141045_add_tradingview_market_source.sql");
  assert.match(next, /add constraint mogmine_market_candles_source_check\s+check \(source in \('databento', 'tradingview', 'yahoo_finance'\)\)/);
  for (const row of ["old", "new"]) {
    assert.ok(next.includes(`case ${row}.source when 'databento' then 3 when 'tradingview' then 2 else 1 end`));
  }
  assert.match(next, /if new_rank < old_rank then return null; end if/);
});
