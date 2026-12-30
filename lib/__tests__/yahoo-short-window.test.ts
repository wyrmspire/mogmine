import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { YahooFinanceProvider } from "../market-data/yahoo.ts";

const MINUTE = 60_000;
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const body = (times: number[]) => {
  const column = times.map(() => 7462.5);
  return { chart: { error: null, result: [times.length
    ? { timestamp: times.map((t) => t / 1000), indicators: { quote: [{ open: column, high: column, low: column, close: column, volume: times.map(() => 1) }] } }
    : { indicators: { quote: [{}] } }] } };
};

/** Answers dated requests with `dated` and range requests with `ranged`, and keeps every URL. */
function fakeYahoo(dated: number[], ranged: number[]) {
  const asked: URL[] = [];
  globalThis.fetch = (async (input: string) => {
    const url = new URL(input);
    asked.push(url);
    return Response.json(body(url.searchParams.has("range") ? ranged : dated));
  }) as typeof fetch;
  return asked;
}

const now = Math.floor(Date.now() / MINUTE) * MINUTE;
const from = now - 120 * MINUTE;
const to = now - 60 * MINUTE;
const window = { timeframe: "1m" as const, from: new Date(from), to: new Date(to) };
const yahoo = new YahooFinanceProvider();

test("an empty dated answer is asked again by range and cut to the window", async () => {
  const asked = fakeYahoo([], [from - MINUTE, from, from + MINUTE, to, to + MINUTE]);
  const bars = await yahoo.getTickerCandles("MES=F", window);
  assert.deepEqual(bars.map((bar) => bar.time), [from, from + MINUTE, to]);
  assert.equal(asked.length, 2);
  assert.equal(asked[1].searchParams.get("range"), "8d");
  assert.equal(asked[1].searchParams.has("period1"), false);
});

test("a dated answer with bars is used as it is", async () => {
  const asked = fakeYahoo([from], [from, to]);
  assert.equal((await yahoo.getTickerCandles("MES=F", window)).length, 1);
  assert.equal(asked.length, 1);
});

test("both answers empty means no candles, after one more ask", async () => {
  const asked = fakeYahoo([], []);
  assert.deepEqual(await yahoo.getTickerCandles("MESH27.CME", window), []);
  assert.equal(asked.length, 2);
});

test("windows out of reach, future windows and stocks are not asked twice", async () => {
  const day = 1440 * MINUTE;
  const asked = fakeYahoo([], [from]);
  await yahoo.getTickerCandles("MES=F", { timeframe: "1m", from: new Date(now - 12 * day), to: new Date(now - 9 * day) });
  await yahoo.getTickerCandles("MES=F", { timeframe: "1m", from: new Date(now + day), to: new Date(now + 2 * day) });
  await yahoo.getTickerCandles("SPY", window);
  assert.equal(asked.length, 3);
});

test("five minute candles use a month", async () => {
  const asked = fakeYahoo([], [from]);
  await yahoo.getTickerCandles("MES=F", { ...window, timeframe: "5m" });
  assert.equal(asked[1].searchParams.get("range"), "1mo");
});

test("a window that starts before the reach stays empty instead of coming back cut short", async () => {
  const asked = fakeYahoo([], [from]);
  const bars = await yahoo.getTickerCandles("MES=F", { timeframe: "1m", from: new Date(now - 9 * 1440 * MINUTE), to: new Date(to) });
  assert.deepEqual(bars, []);
  assert.equal(asked.length, 1);
});

test("a failed second ask keeps the empty answer", async () => {
  let calls = 0;
  globalThis.fetch = (async () => { calls += 1; return calls === 1 ? Response.json(body([])) : new Response("busy", { status: 429 }); }) as typeof fetch;
  assert.deepEqual(await yahoo.getTickerCandles("MES=F", window), []);
  assert.equal(calls, 2);
});
