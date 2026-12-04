// Wave 20: write-through top-up. When loadAgentCandles fetches Yahoo bars to fill an archive gap, the fetched
// edge bars are persisted through the loader's archive writer; archive bars are never rewritten, a Databento
// row is never overwritten by a Yahoo write-through, and a failing or absent writer never changes the response.
// Everything runs against fakes: a provider double (the real Yahoo symbol mapping, no network), a fake archive
// reader, and writer doubles — including one that reproduces the database source-precedence trigger.
import test from "node:test";
import assert from "node:assert/strict";
import { createCandleLoader, loadAgentCandles } from "../agent/candles.ts";
import type { ArchiveCandleReader, CandleQuery } from "../agent/candles.ts";
import type { ArchiveResult } from "../market-data/archive.ts";
import type { ArchiveRow, ArchiveSource } from "../market-data/top-up.ts";
import type { ArchiveCandleWriter } from "../market-data/write-through.ts";
import type { Candle } from "../trades.ts";
import type { MarketDataProvider, MarketDataQuery } from "../market-data/types.ts";
import { YahooFinanceProvider } from "../market-data/yahoo.ts";

const NOW = Date.parse("2026-11-25T12:00:00.000Z");
const MIN = 60_000;
const FROM = Date.parse("2026-11-23T15:00:00.000Z"); // Monday 09:00 CT, inside regular hours.

/** One bar per minute from `startMs`, flat at `price` (high/low a quarter point either side). */
function flatBars(startMs: number, count: number, price: number, stepMs = MIN): Candle[] {
  return Array.from({ length: count }, (_, index) => ({
    time: startMs + index * stepMs, open: price, high: price + 0.25, low: price - 0.25, close: price, volume: 100,
  }));
}

/** A provider double: fixed bars, counts calls. The symbol mapping is the real Yahoo one (no network). */
function fakeProvider(bars: Candle[]): MarketDataProvider & { calls: { count: number } } {
  const real = new YahooFinanceProvider();
  const calls = { count: 0 };
  return {
    name: "yahoo_finance",
    calls,
    resolveProviderSymbol: (symbol: string) => real.resolveProviderSymbol(symbol),
    supportsTickData: () => false,
    async getCandles(_query: MarketDataQuery) {
      calls.count += 1;
      return bars.map((bar) => ({ ...bar }));
    },
  };
}

/** An archive reader double serving fixed bars (or null for "archive unconfigured"). */
function fakeArchive(bars: Candle[] | null): ArchiveCandleReader {
  return async (): Promise<ArchiveResult | null> => (bars === null ? null : {
    candles: bars.map((bar) => ({ ...bar })),
    sources: ["yahoo_finance"],
    sourceLabel: "Market Archive",
    providerName: "supabase_archive",
  });
}

/** A writer double recording every batch it is handed. */
function recordingWriter() {
  const batches: ArchiveRow[][] = [];
  return {
    batches,
    rows: () => batches.flat(),
    writer: async (rows: ArchiveRow[]) => { batches.push(rows.map((row) => ({ ...row }))); },
  };
}

function query(overrides: Partial<CandleQuery> = {}): CandleQuery {
  return { symbol: "MES", timeframe: "1m", from: FROM, to: FROM + 60 * MIN, ...overrides };
}

test("write-through: a tail-gap fetch upserts exactly the fetched tail bars", async () => {
  const archiveBars = flatBars(FROM, 30, 7000); // archive holds 15:00-15:29
  const provider = fakeProvider(flatBars(FROM, 60, 7001)); // Yahoo is asked only for the tail; the double returns all
  const rec = recordingWriter();
  const loader = createCandleLoader({ provider, archive: fakeArchive(archiveBars), archiveWriter: rec.writer, now: () => NOW });

  const loaded = await loadAgentCandles(loader, query(), "tok");
  assert.equal(loaded.ok, true);
  if (!loaded.ok) return;
  assert.equal(loaded.value.bars.length, 60);
  assert.equal(loaded.value.provider, "supabase_archive+yahoo_finance");

  const rows = rec.rows();
  assert.equal(rows.length, 30);
  assert.deepEqual(rows.map((row) => row.ts), flatBars(FROM + 30 * MIN, 30, 0).map((bar) => new Date(bar.time).toISOString()));
  for (const row of rows) {
    assert.equal(row.symbol, "MES=F");
    assert.equal(row.timeframe, "1m");
    assert.equal(row.source, "yahoo_finance");
    assert.equal(row.close, 7001); // the fetched Yahoo values, not the archive's
  }
});

test("write-through: a head-gap fetch upserts exactly the fetched head bars", async () => {
  const archiveBars = flatBars(FROM + 30 * MIN, 30, 7000); // archive holds 15:30-15:59
  const provider = fakeProvider(flatBars(FROM, 60, 7001));
  const rec = recordingWriter();
  const loader = createCandleLoader({ provider, archive: fakeArchive(archiveBars), archiveWriter: rec.writer, now: () => NOW });

  const loaded = await loadAgentCandles(loader, query(), "tok");
  assert.equal(loaded.ok, true);
  if (!loaded.ok) return;
  assert.equal(loaded.value.bars.length, 60);

  const rows = rec.rows();
  assert.equal(rows.length, 30);
  assert.deepEqual(rows.map((row) => row.ts), flatBars(FROM, 30, 0).map((bar) => new Date(bar.time).toISOString()));
  assert.ok(rows.every((row) => row.symbol === "MES=F" && row.source === "yahoo_finance"));
});

test("write-through: a full-window archive hit writes nothing and never calls upstream", async () => {
  const provider = fakeProvider(flatBars(FROM, 60, 7001));
  const rec = recordingWriter();
  const loader = createCandleLoader({ provider, archive: fakeArchive(flatBars(FROM, 60, 7000)), archiveWriter: rec.writer, now: () => NOW });

  const loaded = await loadAgentCandles(loader, query(), "tok");
  assert.equal(loaded.ok, true);
  if (!loaded.ok) return;
  assert.equal(loaded.value.provider, "supabase_archive");
  assert.equal(provider.calls.count, 0);
  assert.equal(rec.batches.length, 0);
});

test("write-through: a Yahoo bar colliding with a stored Databento bar never overwrites it", async () => {
  // A writer double reproducing the database trigger (mogmine_preserve_databento_candle):
  // keyed by (symbol, timeframe, ts); a lower-rank source cannot replace a higher-rank row.
  const RANK: Record<ArchiveSource, number> = { yahoo_finance: 1, tradingview: 2, databento: 3 };
  const stored = new Map<string, Omit<ArchiveRow, "source"> & { source: ArchiveSource }>();
  const keyOf = (row: { symbol: string; timeframe: string; ts: string }) => `${row.symbol}|${row.timeframe}|${row.ts}`;
  const databentoTs = new Date(FROM + 15 * MIN).toISOString();
  stored.set(keyOf({ symbol: "MES=F", timeframe: "1m", ts: databentoTs }), {
    symbol: "MES=F", timeframe: "1m", ts: databentoTs, open: 7000, high: 7000, low: 7000, close: 7000, volume: 1, source: "databento",
  });
  const writer = async (rows: ArchiveRow[]) => {
    for (const row of rows) {
      const existing = stored.get(keyOf(row));
      if (existing && RANK[row.source] < RANK[existing.source]) continue;
      stored.set(keyOf(row), row);
    }
  };

  // The archive reader sees nothing (a full-window miss), so the loader fetches the whole window —
  // including a Yahoo bar at the Databento timestamp. Precedence must protect the stored row.
  const provider = fakeProvider(flatBars(FROM, 60, 7001));
  const loader = createCandleLoader({ provider, archive: fakeArchive(null), archiveWriter: writer, now: () => NOW });
  const loaded = await loadAgentCandles(loader, query(), "tok");
  assert.equal(loaded.ok, true);

  const protectedRow = stored.get(keyOf({ symbol: "MES=F", timeframe: "1m", ts: databentoTs }));
  assert.equal(protectedRow?.source, "databento");
  assert.equal(protectedRow?.close, 7000);
  assert.equal(stored.size, 60); // the other 59 fetched bars landed as yahoo_finance
  const neighbour = stored.get(keyOf({ symbol: "MES=F", timeframe: "1m", ts: new Date(FROM + 14 * MIN).toISOString() }));
  assert.equal(neighbour?.source, "yahoo_finance");
  assert.equal(neighbour?.close, 7001);
});

test("write-through: a throwing writer leaves the response unchanged and successful", async () => {
  const archiveBars = flatBars(FROM, 30, 7000);
  const setup = (archiveWriter?: (rows: ArchiveRow[]) => Promise<void>) => createCandleLoader({
    provider: fakeProvider(flatBars(FROM, 60, 7001)), archive: fakeArchive(archiveBars), archiveWriter, now: () => NOW,
  });
  const control = await loadAgentCandles(setup(undefined), query(), "tok");
  assert.equal(control.ok, true);

  const errors: unknown[] = [];
  const originalError = console.error;
  console.error = (...args: unknown[]) => { errors.push(args); };
  try {
    const loaded = await loadAgentCandles(setup(async () => { throw new Error("store down"); }), query(), "tok");
    assert.equal(loaded.ok, true);
    assert.deepEqual(loaded, control);
  } finally {
    console.error = originalError;
  }
  assert.equal(errors.length, 1); // logged, not surfaced
});

test("write-through: an unconfigured writer (null) leaves the response unchanged", async () => {
  const archiveBars = flatBars(FROM, 30, 7000);
  const setup = (archiveWriter?: ArchiveCandleWriter | null) => createCandleLoader({
    provider: fakeProvider(flatBars(FROM, 60, 7001)), archive: fakeArchive(archiveBars), archiveWriter, now: () => NOW,
  });
  const control = await loadAgentCandles(setup(undefined), query(), "tok");
  const loaded = await loadAgentCandles(setup(null), query(), "tok");
  assert.equal(loaded.ok, true);
  assert.deepEqual(loaded, control);
});

test("write-through: an MNQ gap load writes MNQ bars (the symbol follows the request)", async () => {
  const provider = fakeProvider(flatBars(FROM, 10, 21000));
  const rec = recordingWriter();
  const loader = createCandleLoader({ provider, archive: fakeArchive(null), archiveWriter: rec.writer, now: () => NOW });

  const loaded = await loadAgentCandles(loader, query({ symbol: "MNQ", to: FROM + 10 * MIN }), "tok");
  assert.equal(loaded.ok, true);
  const rows = rec.rows();
  assert.equal(rows.length, 10);
  assert.ok(rows.every((row) => row.symbol === "MNQ=F" && row.timeframe === "1m" && row.source === "yahoo_finance"));
});

test("write-through: 5m loads do not write (coarser timeframes aggregate from archived 1m on read)", async () => {
  const provider = fakeProvider(flatBars(FROM, 12, 7001, 5 * MIN));
  const rec = recordingWriter();
  const loader = createCandleLoader({ provider, archive: fakeArchive(null), archiveWriter: rec.writer, now: () => NOW });

  const loaded = await loadAgentCandles(loader, query({ timeframe: "5m" }), "tok");
  assert.equal(loaded.ok, true);
  if (!loaded.ok) return;
  assert.equal(loaded.value.bars.length, 12);
  assert.equal(rec.batches.length, 0);
});
