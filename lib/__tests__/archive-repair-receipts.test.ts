import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { YahooFinanceProvider, type YahooCandlesReceipt } from "../market-data/yahoo.ts";
import {
  calculateMissingRanges, classifyNoBarWindow, reconcileSessionCoverage, runArchiveTopUp, sessionWindow,
  type ArchiveRow, type ArchiveSource, type JobResult, type RollRow, type TopUpStore,
} from "../market-data/top-up.ts";
import { runMarketTopUp } from "../agent/market-topup.ts";
import type { Candle } from "../trades.ts";

const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const body = (times: number[]) => {
  const column = times.map(() => 7462.5);
  return { chart: { error: null, result: [times.length
    ? { timestamp: times.map((t) => t / 1000), indicators: { quote: [{ open: column, high: column, low: column, close: column, volume: times.map(() => 1) }] } }
    : { indicators: { quote: [{}] } }] } };
};

/** Fake Yahoo driven by a handler: (url, callNumber) -> Response. Records every URL. */
function fakeYahoo(handler: (url: URL, call: number) => Response) {
  const asked: URL[] = [];
  globalThis.fetch = (async (input: string) => {
    const url = new URL(input);
    asked.push(url);
    return handler(url, asked.length);
  }) as typeof fetch;
  return asked;
}

const datedOrRanged = (dated: number[], ranged: number[]) => (url: URL) =>
  Response.json(body(url.searchParams.has("range") ? ranged : dated));

const now = Math.floor(Date.now() / MINUTE) * MINUTE;
const yahoo = new YahooFinanceProvider();
const win = (fromMs: number, toMs: number) => ({ timeframe: "1m" as const, from: new Date(fromMs), to: new Date(toMs) });

test("5-day window: empty dated answer retries by range, receipt keeps both attempts and bounds", async () => {
  const from = now - 5 * DAY, to = now - 4 * DAY;
  const asked = fakeYahoo(datedOrRanged([], [from - MINUTE, from, from + MINUTE, to - MINUTE, to + MINUTE]));
  const { candles, receipt } = await yahoo.getTickerCandlesWithReceipt("MES=F", win(from, to));
  assert.deepEqual(candles.map((b) => b.time), [from, from + MINUTE, to - MINUTE]);
  assert.equal(asked.length, 2);
  assert.equal(receipt.requested_from, new Date(from).toISOString());
  assert.equal(receipt.requested_to, new Date(to).toISOString());
  assert.equal(receipt.dated.outcome, "no_data");
  assert.equal(receipt.dated.first_ts, null);
  assert.equal(receipt.trailing_range_attempt.outcome, "bars");
  assert.equal(receipt.trailing_range_attempt.bars, 3);
  // Returned bounds are the clipped bars, not the wider range answer.
  assert.equal(receipt.trailing_range_attempt.first_ts, new Date(from).toISOString());
  assert.equal(receipt.trailing_range_attempt.last_ts, new Date(to - MINUTE).toISOString());
});

test("9-day window: dated empty is out of trailing reach, and the receipt says not attempted", async () => {
  const from = now - 9 * DAY, to = now - 8 * DAY;
  const asked = fakeYahoo(datedOrRanged([], [from]));
  const { candles, receipt } = await yahoo.getTickerCandlesWithReceipt("MES=F", win(from, to));
  assert.deepEqual(candles, []);
  assert.equal(asked.length, 1);
  assert.equal(receipt.dated.outcome, "no_data");
  assert.equal(receipt.trailing_range_attempt.outcome, "not_attempted");
  assert.equal(receipt.trailing_range_attempt.reason, "start_too_old");
});

test("20-day window: a successful dated answer is preserved and no trailing request is made", async () => {
  const from = now - 20 * DAY, to = now - 19 * DAY;
  const asked = fakeYahoo(datedOrRanged([from, from + MINUTE], [to]));
  const { candles, receipt } = await yahoo.getTickerCandlesWithReceipt("MES=F", win(from, to));
  assert.deepEqual(candles.map((b) => b.time), [from, from + MINUTE]);
  assert.equal(asked.length, 1);
  assert.equal(receipt.dated.outcome, "bars");
  assert.equal(receipt.dated.first_ts, new Date(from).toISOString());
  assert.equal(receipt.dated.last_ts, new Date(from + MINUTE).toISOString());
  assert.equal(receipt.trailing_range_attempt.outcome, "not_attempted");
  assert.equal(receipt.trailing_range_attempt.reason, "dated_returned_bars");
});

test("chunk straddling the 8-day boundary is not retried; the following in-range chunk is", async () => {
  const asked = fakeYahoo(datedOrRanged([], [now - 2 * DAY]));
  const straddle = await yahoo.getTickerCandlesWithReceipt("MES=F", win(now - 9 * DAY, now - 2 * DAY));
  assert.equal(straddle.receipt.trailing_range_attempt.outcome, "not_attempted");
  assert.equal(straddle.receipt.trailing_range_attempt.reason, "start_too_old");
  assert.equal(straddle.receipt.requested_from, new Date(now - 9 * DAY).toISOString());
  const next = await yahoo.getTickerCandlesWithReceipt("MES=F", win(now - 2 * DAY, now - DAY));
  assert.equal(next.receipt.trailing_range_attempt.outcome, "bars");
  assert.equal(asked.length, 3); // dated only for the straddle, dated + range for the next chunk
});

test("a failed retry is recorded as upstream_error while the dated empty answer stands", async () => {
  const from = now - 120 * MINUTE, to = now - 60 * MINUTE;
  fakeYahoo((url, call) => call === 1 ? Response.json(body([])) : new Response("busy", { status: 500 }));
  const { candles, receipt } = await yahoo.getTickerCandlesWithReceipt("MES=F", win(from, to));
  assert.deepEqual(candles, []);
  assert.equal(receipt.dated.outcome, "no_data");
  assert.equal(receipt.trailing_range_attempt.outcome, "upstream_error");
  // The plain API keeps its old contract: a failed second ask keeps the empty answer.
  fakeYahoo((url, call) => call === 1 ? Response.json(body([])) : new Response("busy", { status: 500 }));
  assert.deepEqual(await yahoo.getTickerCandles("MES=F", win(from, to)), []);
});

test("a dated upstream failure is recorded in the receipt, and the plain API still throws", async () => {
  const from = now - 120 * MINUTE, to = now - 60 * MINUTE;
  fakeYahoo(() => new Response("down", { status: 503 }));
  const { candles, receipt } = await yahoo.getTickerCandlesWithReceipt("MES=F", win(from, to));
  assert.deepEqual(candles, []);
  assert.equal(receipt.dated.outcome, "upstream_error");
  assert.equal(receipt.trailing_range_attempt.outcome, "not_attempted");
  assert.equal(receipt.trailing_range_attempt.reason, "dated_failed");
  fakeYahoo(() => new Response("down", { status: 503 }));
  await assert.rejects(yahoo.getTickerCandles("MES=F", win(from, to)), /503/);
});

test("a 422 dated answer is out_of_range, not an upstream error and not plain empty", async () => {
  const from = now - 20 * DAY, to = now - 19 * DAY;
  fakeYahoo(() => new Response("range too old", { status: 422 }));
  const { receipt } = await yahoo.getTickerCandlesWithReceipt("MES=F", win(from, to));
  assert.equal(receipt.dated.outcome, "out_of_range");
  assert.equal(receipt.trailing_range_attempt.reason, "start_too_old");
});

test("an empty scheduled interval is legitimately empty only with no expected minutes and no failure", () => {
  const noData = { outcome: "no_data" as const, bars: 0, first_ts: null, last_ts: null };
  const notAttempted = { outcome: "not_attempted" as const, reason: "start_too_old" as const, bars: 0, first_ts: null, last_ts: null };
  const failed = { outcome: "upstream_error" as const, bars: 0, first_ts: null, last_ts: null };
  // A weekend interval: the calendar expects no session minutes, and nothing failed.
  assert.equal(classifyNoBarWindow({ expectedSessionMinutes: 0, dated: noData, trailingRangeAttempt: notAttempted }), "legitimately_empty");
  // A real session window that came back empty stays unclassified, never a confirmed closed session.
  assert.equal(classifyNoBarWindow({ expectedSessionMinutes: 1380, dated: noData, trailingRangeAttempt: notAttempted }), "no_data_unclassified");
  // An upstream failure disqualifies the legitimate-empty call even in a scheduled gap.
  assert.equal(classifyNoBarWindow({ expectedSessionMinutes: 0, dated: noData, trailingRangeAttempt: failed }), "no_data_unclassified");
});

test("preservation: stored partial bars and new bars combine without regressing coverage", () => {
  const { start, end } = sessionWindow("2026-12-01");
  const stored = [0, 1, 2].map((i) => ({ ts: new Date(start + i * MINUTE).toISOString(), source: "databento" as ArchiveSource }));
  const fresh: Candle[] = [2, 3].map((i) => ({ time: start + i * MINUTE, open: 1, high: 1, low: 1, close: 1, volume: 1 }));
  const reconciled = reconcileSessionCoverage(start, end, stored, fresh);
  assert.deepEqual(reconciled.timestamps, [0, 1, 2, 3].map((i) => start + i * MINUTE));
  assert.equal(reconciled.source, "databento"); // the higher-rank stored source is kept
  assert.equal(reconciled.status, "partial");
});

// --- Top-up level: receipts ride the summary, and Databento sessions stay skipped. ---

const barsAt = (fromIso: string, count: number, price: number): Candle[] =>
  Array.from({ length: count }, (_, i) => ({
    time: Date.parse(fromIso) + i * MINUTE, open: price, high: price, low: price, close: price, volume: 1,
  }));

function fakeStore(databento: string[] = []) {
  const rows = new Map<string, ArchiveRow>();
  const jobs: JobResult[] = [];
  const store: TopUpStore = {
    lastCandleTs: async () => "2026-11-30T20:00:00.000Z",
    contractAsOf: async () => "MESZ6",
    databentoSessions: async () => new Set(databento),
    databentoCloses: async () => [],
    readStoredSessionBars: async () => [],
    upsertCandles: async (batch) => { for (const row of batch) rows.set(row.ts, row); },
    upsertCoverage: async () => {},
    upsertRoll: async (_row: RollRow) => {},
    startJob: async () => "job",
    finishJob: async (_id, result) => { jobs.push(result); },
  };
  return { store, rows, jobs };
}

const receiptFor = (candles: Candle[]): YahooCandlesReceipt => ({
  requested_from: "", requested_to: "", trailing_range: "8d",
  dated: { outcome: candles.length ? "bars" : "no_data", bars: candles.length, first_ts: candles.length ? new Date(candles[0].time).toISOString() : null, last_ts: candles.length ? new Date(candles[candles.length - 1].time).toISOString() : null },
  trailing_range_attempt: { outcome: "not_attempted", reason: "dated_returned_bars", bars: 0, first_ts: null, last_ts: null },
});

test("repair run: per-chunk receipts ride the summary with chunk bounds", async () => {
  const { store } = fakeStore();
  const { start, end } = sessionWindow("2026-12-01");
  const full = barsAt(new Date(start).toISOString(), 1380, 7000);
  const series: Record<string, Candle[]> = {
    "MES=F": full, "MESZ26.CME": full, "MESH27.CME": full.map((b) => ({ ...b, close: 7060 })),
  };
  const summary = await runArchiveTopUp(
    store,
    async (ticker, from, to) => (series[ticker] ?? []).filter((b) => b.time >= from.getTime() && b.time < to.getTime()),
    new Date("2026-12-01T23:00:00Z"),
    { from: start, to: end },
    async (ticker, from, to) => {
      const candles = (series[ticker] ?? []).filter((b) => b.time >= from.getTime() && b.time < to.getTime());
      return { candles, receipt: receiptFor(candles) };
    },
  );
  assert.equal(summary.sessions[0].status, "complete");
  assert.equal(summary.attempts?.length, 3); // one chunk per ticker
  assert.deepEqual(summary.attempts?.map((a) => a.ticker).sort(), ["MES=F", "MESH27.CME", "MESZ26.CME"]);
  for (const attempt of summary.attempts ?? []) {
    assert.equal(attempt.from, new Date(start).toISOString());
    assert.equal(attempt.to, new Date(end).toISOString());
    assert.equal(attempt.dated.outcome, "bars");
  }
  assert.deepEqual(calculateMissingRanges([start], [start]), []);
});

test("Databento-covered sessions stay skipped even on a receipt-carrying repair run", async () => {
  const { store, rows } = fakeStore(["2026-12-01"]);
  const { start, end } = sessionWindow("2026-12-01");
  const full = barsAt(new Date(start).toISOString(), 1380, 7000);
  const summary = await runArchiveTopUp(
    store,
    async () => full,
    new Date("2026-12-01T23:00:00Z"),
    { from: start, to: end },
    async () => ({ candles: full, receipt: receiptFor(full) }),
  );
  assert.equal(summary.sessions.length, 0);
  assert.equal(summary.bars, 0);
  assert.equal(rows.size, 0);
});

test("runMarketTopUp carries receipts when the provider reports them", async () => {
  const { store } = fakeStore(["2026-12-01"]);
  const fakeYahooProvider = {
    getTickerCandles: async () => [] as Candle[],
    getTickerCandlesWithReceipt: async (_ticker: string, query: { from: Date; to: Date }) => ({
      candles: [] as Candle[],
      receipt: {
        requested_from: query.from.toISOString(), requested_to: query.to.toISOString(), trailing_range: "8d",
        dated: { outcome: "no_data" as const, bars: 0, first_ts: null, last_ts: null },
        trailing_range_attempt: { outcome: "not_attempted" as const, reason: "start_too_old" as const, bars: 0, first_ts: null, last_ts: null },
      },
    }),
  };
  const result = await runMarketTopUp(store, fakeYahooProvider, {
    symbol: "MES", timeframe: "1m",
    from: "2026-11-30T23:00:00.000Z", to: "2026-12-01T22:00:00.000Z",
  }, new Date("2026-12-01T23:00:00Z"));
  assert.ok(result.attempts && result.attempts.length >= 3);
  assert.equal(result.attempts[0].trailing_range_attempt.reason, "start_too_old");
});
