import assert from "node:assert/strict";
import test from "node:test";
import { createCandleLoader } from "../agent/candles.ts";
import { runTradeCheck } from "../agent/trade-check.ts";
import type { JournalCommands } from "../commands/journal-commands.ts";
import { equityIndexSessionBounds } from "../session.ts";
import type { Candle } from "../trades.ts";

const MINUTE = 60_000;
const ENTRY = "2026-11-23T21:40:00Z";
const EXIT = "2026-11-23T23:20:00Z";
const NOW = Date.parse("2026-11-25T12:00:00Z");
const commands = {
  list: async () => ({ ok: true, value: [] }),
  readSingleton: async () => ({ ok: true, value: null }),
} as unknown as JournalCommands;

function bar(time: number, price: number): Candle {
  return { time, open: price, high: price + 1, low: price - 1, close: price, volume: 100 };
}

function session(date: string, price: number) {
  const { open, close } = equityIndexSessionBounds(date);
  return Array.from({ length: (close - open) / MINUTE }, (_, i) => bar(open + i * MINUTE, price));
}

async function check(bars: Candle[], prices: { entry_price: number; exit_price?: number }, now = NOW) {
  const loader = createCandleLoader({ now: () => now, provider: {
    name: "yahoo_finance", resolveProviderSymbol: () => "MES=F", supportsTickData: () => false,
    getCandles: async ({ from, to }) => bars.filter(({ time }) => time >= +from && time < +to),
  } });
  const result = await runTradeCheck({ kind: "draft", body: {
    symbol: "MES", direction: "LONG", quantity: 1, entry_time: ENTRY, ...prices,
    ...(prices.exit_price !== undefined ? { exit_time: EXIT } : {}),
  } }, { commands, loader, limitKey: "test", now });
  assert.ok(result.ok, result.ok ? undefined : result.message);
  return result.data;
}

test("each fill is checked against only its own session, even when both prices fit the combined range", async () => {
  const result = await check([...session("2026-11-23", 6000), ...session("2026-11-24", 6200)],
    { entry_price: 6200, exit_price: 6200 });
  assert.deepEqual(result.session_plausibility.map(({ role, session_date, status, range }) => ({ role, session_date, status, range })), [
    { role: "entry", session_date: "2026-11-23", status: "implausible", range: { low: 5999, high: 6001 } },
    { role: "exit", session_date: "2026-11-24", status: "plausible", range: { low: 6199, high: 6201 } },
  ]);
  const warnings = result.warnings.filter(({ code }) => code === "price_out_of_range");
  assert.equal(warnings.length, 1);
  assert.match(warnings[0].message, /entry_price 6200 .* 5999-6001/);
  assert.deepEqual(result.fills.map(({ fill_window }) => fill_window.status), ["implausible", "plausible"]);
  assert.equal(result.evidence.hold_coverage, "complete");
});

test("no candles leaves both checks unverified and hold evidence missing", async () => {
  const result = await check([], { entry_price: 6000, exit_price: 6200 });
  for (const { fill_window, match } of result.fills) {
    assert.equal(match, "no-bars");
    assert.equal(fill_window.status, "unverified");
    assert.equal(fill_window.evidence.coverage, "missing");
  }
  assert.equal(result.evidence.hold_coverage, "missing");
  assert.ok(result.session_plausibility.every(({ status, range, evidence }) =>
    status === "unverified" && range === null && evidence.coverage === "missing"));
});

test("partial candles preserve a matching observation without verifying the fill or session", async () => {
  const result = await check([bar(Date.parse(ENTRY), 6000)], { entry_price: 6000, exit_price: 6200 });
  const [entry] = result.fills;
  assert.equal(entry.match, "stated");
  assert.equal(entry.fill_window.status, "unverified");
  assert.deepEqual(entry.fill_window.evidence, {
    from: Date.parse(ENTRY) - 5 * MINUTE, to: Date.parse(ENTRY) + 6 * MINUTE,
    coverage: "partial", expected_bars: 11, observed_bars: 1,
  });
  assert.equal(result.evidence.hold_coverage, "partial");
  const [entrySession, exitSession] = result.session_plausibility;
  assert.equal(entrySession.status, "unverified");
  assert.equal(entrySession.evidence.coverage, "partial");
  assert.equal(entrySession.evidence.provider, "yahoo_finance");
  assert.equal(exitSession.evidence.coverage, "missing");
});

test("a complete fill window can disagree with a plausible session range", async () => {
  const earlier = bar(Date.parse(ENTRY) - 10 * MINUTE, 6030);
  const bars = session("2026-11-23", 6000).map((candle) => candle.time === earlier.time ? earlier : candle);
  const result = await check(bars, { entry_price: 6030 });
  assert.equal(result.session_plausibility[0].status, "plausible");
  assert.equal(result.fills[0].fill_window.status, "implausible");
  assert.equal(result.fills[0].match, "outside");
  assert.equal(result.fills[0].fill_window.evidence.observed_bars, 11);
});

test("a live session and an incomplete nonmatching fill window stay unverified", async () => {
  const now = Date.parse(ENTRY) + 2 * MINUTE;
  const result = await check(session("2026-11-23", 6000), { entry_price: 6200 }, now);
  assert.equal(result.fills[0].match, "outside");
  assert.equal(result.fills[0].fill_window.status, "unverified");
  assert.equal(result.fills[0].fill_window.evidence.observed_bars, 7);
  assert.equal(result.session_plausibility[0].status, "unverified");
  assert.equal(result.session_plausibility[0].evidence.coverage, "partial");
  assert.ok(result.warnings.every(({ code }) => code !== "price_out_of_range"));
});
