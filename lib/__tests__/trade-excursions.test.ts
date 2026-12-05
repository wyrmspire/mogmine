// MM-W16 C: opt-in trade excursions (`GET /api/v1/records/trades/{id}?include=excursions`).
// Covers LONG/SHORT closed trades, partial coverage, open trades, unavailable bars, and Practice
// replay-cursor clamping — through `dispatchAgentRoute` and `computeTradeExcursions`.
import test from "node:test";
import assert from "node:assert/strict";
import { dispatchAgentRoute } from "../agent/dispatch.ts";
import type { AgentWho } from "../agent/dispatch.ts";
import { createCandleLoader } from "../agent/candles.ts";
import type { ArchiveCandleReader, CandleLoader } from "../agent/candles.ts";
import { createRateLimiter } from "../agent/http.ts";
import { computeTradeExcursions, parseIncludeExcursions } from "../agent/trade-excursions.ts";
import type { TradeExcursionsResult } from "../agent/trade-excursions.ts";
import { createJournalCommands } from "../commands/journal-commands.ts";
import { createLocalAdapter, createMemoryCandleStore, createMemoryKeyValueStore } from "../persistence/local-adapter.ts";
import { makeAccount } from "../accounts.ts";
import type { MarketDataProvider } from "../market-data/types.ts";
import type { Candle } from "../trades.ts";

const WHO: AgentWho = { userId: "owner", tokenId: "tok-ex", scopes: ["read"] };
const MINUTE_MS = 60_000;
const DAY = "2026-11-23";
const BASE_MS = Date.parse(`${DAY}T15:00:00.000Z`);

function setup() {
  const store = createMemoryKeyValueStore();
  const adapter = createLocalAdapter({ kind: "mock", store, candles: createMemoryCandleStore() });
  return { commands: createJournalCommands(adapter.repositories) };
}

function bar(minuteOffset: number, low: number, high: number, open = (low + high) / 2, close = open): Candle {
  return { time: BASE_MS + minuteOffset * MINUTE_MS, open, high, low, close, volume: 100 };
}

interface FakeLoaderOptions {
  archiveBars?: Candle[];
  providerBars?: Candle[];
  providerThrows?: boolean;
  nowMs?: number;
  upstreamLimit?: number;
}

function makeLoader(options: FakeLoaderOptions = {}): {
  loader: CandleLoader;
  archiveQueries: Array<{ symbol: string; timeframe: string; from: number; to: number }>;
  providerQueries: Array<{ symbol: string; timeframe: string; from: number; to: number }>;
} {
  const archiveQueries: Array<{ symbol: string; timeframe: string; from: number; to: number }> = [];
  const providerQueries: Array<{ symbol: string; timeframe: string; from: number; to: number }> = [];
  const now = () => options.nowMs ?? Date.parse("2026-11-23T16:00:00.000Z");

  const provider: MarketDataProvider = {
    name: "fake-yahoo",
    resolveProviderSymbol: (symbol) => `${symbol}=F`,
    supportsTickData: () => false,
    async getCandles(query) {
      providerQueries.push({
        symbol: query.symbol,
        timeframe: query.timeframe,
        from: query.from.getTime(),
        to: query.to.getTime(),
      });
      if (options.providerThrows) throw new Error("upstream down");
      const from = query.from.getTime();
      const to = query.to.getTime();
      return (options.providerBars ?? []).filter((b) => b.time >= from && b.time < to);
    },
  };

  const archive: ArchiveCandleReader = async (query) => {
    const from = query.from.getTime();
    const to = query.to.getTime();
    archiveQueries.push({ symbol: query.symbol, timeframe: query.timeframe, from, to });
    if (!options.archiveBars) return null;
    const candles = options.archiveBars.filter((b) => b.time >= from && b.time < to);
    return {
      candles,
      sources: ["databento"],
      sourceLabel: "Databento Archive",
      providerName: "databento_archive",
    };
  };

  const loader = createCandleLoader({
    provider,
    archive,
    now,
    upstream: createRateLimiter({ limit: options.upstreamLimit ?? 15, windowMs: MINUTE_MS, now }),
  });

  return { loader, archiveQueries, providerQueries };
}

function makeTrade(over: Record<string, unknown> = {}) {
  return {
    id: "trade-long",
    symbol: "MES",
    direction: "LONG",
    quantity: 1,
    status: "closed",
    entry_time: `${DAY}T15:00:00.000Z`,
    exit_time: `${DAY}T15:05:00.000Z`,
    entry_price: 6000,
    exit_price: 6004,
    stop_loss_price: 5995,
    initial_stop_price: 5995,
    initial_stop_set_at: `${DAY}T14:59:00.000Z`,
    account_id: null,
    playbook_id: null,
    ...over,
  };
}

// ---- query param parser --------------------------------------------------------------------------------------------

test("parseIncludeExcursions parses standalone, comma-separated, and repeated include params", () => {
  assert.equal(parseIncludeExcursions(new URLSearchParams("")), false);
  assert.equal(parseIncludeExcursions(new URLSearchParams("include=derived")), false);
  assert.equal(parseIncludeExcursions(new URLSearchParams("include=excursions")), true);
  assert.equal(parseIncludeExcursions(new URLSearchParams("include=derived,excursions")), true);
  assert.equal(parseIncludeExcursions(new URLSearchParams("include=derived, excursions ")), true);
  assert.equal(parseIncludeExcursions(new URLSearchParams("include=derived&include=excursions")), true);
});

// ---- closed LONG & SHORT -------------------------------------------------------------------------------------------

test("closed LONG trade computes MAE/MFE from inside loaded bars (entry bar excluded)", async () => {
  const { commands } = setup();
  assert.equal((await commands.create("trades", makeTrade())).ok, true);

  // Entry bar (minute 0) has an extreme 5950/6050 wick that must NEVER count (R-POST-1).
  // Inside bars are minutes 1..4 (15:01, 15:02, 15:03, 15:04).
  // Exit bar (minute 5) also must not count.
  const bars = [
    bar(0, 5950, 6050),
    bar(1, 5997.25, 6002),
    bar(2, 5998.5, 6006.75),
    bar(3, 5999, 6004),
    bar(4, 6000, 6005),
    bar(5, 5940, 6080),
  ];
  const { loader, providerQueries } = makeLoader({ archiveBars: bars });

  // Without includeExcursions: opt-in stays absent and loader is untouched.
  const plain = await dispatchAgentRoute({ kind: "read", type: "trades", id: "trade-long" }, commands, WHO, { candleLoader: loader });
  assert.equal(plain.status, 200);
  assert.equal(((plain.body as { data: { excursions?: unknown } }).data).excursions, undefined);

  // With includeExcursions: computes MAE/MFE from the loaded candle set.
  const res = await dispatchAgentRoute(
    { kind: "read", type: "trades", id: "trade-long", includeExcursions: true },
    commands,
    WHO,
    { candleLoader: loader },
  );
  assert.equal(res.status, 200);
  const data = (res.body as { data: { record: { id: string }; excursions: TradeExcursionsResult } }).data;
  assert.equal(data.record.id, "trade-long");
  assert.deepEqual(data.excursions, {
    mae_price: 5997.25,
    mfe_price: 6006.75,
    mae_points: -2.75,
    mfe_points: 6.75,
    coverage: "complete",
    basis: "entry",
    timeframe: "1m",
    source: "databento_archive",
    measured_through: "2026-11-23T15:05:00.000Z",
    bars_used: 4,
    bars_expected: 4,
  });
  assert.equal(providerQueries.length, 0, "complete archive hit must not query upstream Yahoo");
});

test("excursion source reflects the serving provider when the archive falls back upstream", async () => {
  const { commands } = setup();
  assert.equal((await commands.create("trades", makeTrade({ id: "trade-provider" }))).ok, true);

  const { loader, providerQueries } = makeLoader({
    providerBars: [bar(1, 5997.25, 6002), bar(2, 5998.5, 6006.75), bar(3, 5999, 6004), bar(4, 6000, 6005)],
  });
  const res = await dispatchAgentRoute(
    { kind: "read", type: "trades", id: "trade-provider", includeExcursions: true },
    commands,
    WHO,
    { candleLoader: loader },
  );
  assert.equal(res.status, 200);
  const excursions = (res.body as { data: { excursions: TradeExcursionsResult } }).data.excursions;
  assert.equal((excursions as { source?: string }).source, "fake-yahoo");
  assert.equal(providerQueries.length, 1);
});

test("closed SHORT trade computes MAE above entry (negative points) and MFE below entry (positive points)", async () => {
  const { commands } = setup();
  assert.equal((await commands.create("trades", makeTrade({
    id: "trade-short",
    direction: "SHORT",
    entry_price: 6000,
    exit_price: 5994,
    stop_loss_price: 6008,
    initial_stop_price: 6008,
  }))).ok, true);

  const bars = [
    bar(0, 5900, 6100), // entry bar: ignored
    bar(1, 5998, 6004.5),
    bar(2, 5992.25, 6001),
    bar(3, 5995, 6002),
    bar(4, 5994, 5999),
  ];
  const { loader } = makeLoader({ archiveBars: bars });

  const res = await dispatchAgentRoute(
    { kind: "read", type: "trades", id: "trade-short", includeDerived: true, includeExcursions: true },
    commands,
    WHO,
    { candleLoader: loader },
  );
  assert.equal(res.status, 200);
  const data = (res.body as { data: { derived?: unknown; excursions: TradeExcursionsResult } }).data;
  assert.ok(data.derived, "include=derived,excursions returns derived alongside excursions");
  assert.deepEqual(data.excursions, {
    mae_price: 6004.5,
    mfe_price: 5992.25,
    mae_points: -4.5,
    mfe_points: 7.75,
    coverage: "complete",
    basis: "entry",
    timeframe: "1m",
    source: "databento_archive",
    measured_through: "2026-11-23T15:05:00.000Z",
    bars_used: 4,
    bars_expected: 4,
  });
});

test("missing inside bar reports partial coverage", async () => {
  const { commands } = setup();
  assert.equal((await commands.create("trades", makeTrade({ id: "trade-gap" }))).ok, true);

  // Minute 2 is missing; only minutes 1, 3, 4 exist out of 4 expected inside bars.
  const bars = [bar(1, 5999, 6001), bar(3, 5998, 6003), bar(4, 6000, 6002)];
  const { loader } = makeLoader({ archiveBars: bars });

  const res = await dispatchAgentRoute(
    { kind: "read", type: "trades", id: "trade-gap", includeExcursions: true },
    commands,
    WHO,
    { candleLoader: loader },
  );
  assert.equal(res.status, 200);
  const data = (res.body as { data: { excursions: TradeExcursionsResult } }).data;
  assert.deepEqual(data.excursions, {
    mae_price: 5998,
    mfe_price: 6003,
    mae_points: -2,
    mfe_points: 3,
    coverage: "partial",
    basis: "entry",
    timeframe: "1m",
    source: "databento_archive",
    measured_through: "2026-11-23T15:05:00.000Z",
    bars_used: 3,
    bars_expected: 4,
  });
});

// ---- open trade ----------------------------------------------------------------------------------------------------

test("open trade uses closed bars up to now and marks open: true", async () => {
  const { commands } = setup();
  assert.equal((await commands.create("trades", makeTrade({
    id: "trade-open",
    status: "open",
    exit_time: null,
    exit_price: null,
  }))).ok, true);

  // Clock is 15:04:30Z: closed inside bars are 15:01, 15:02, 15:03.
  // Bar 15:04 (still forming at 15:04:30Z) and 15:05 (future) must NOT be included.
  const nowMs = Date.parse(`${DAY}T15:04:30.000Z`);
  const bars = [
    bar(0, 5950, 6050),
    bar(1, 5998, 6002),
    bar(2, 5996.5, 6005),
    bar(3, 5999, 6003),
    bar(4, 5900, 6200), // still forming at 15:04:30Z
    bar(5, 5800, 6300), // future
  ];
  const { loader, archiveQueries } = makeLoader({ archiveBars: bars, nowMs });

  const res = await dispatchAgentRoute(
    { kind: "read", type: "trades", id: "trade-open", includeExcursions: true },
    commands,
    WHO,
    { candleLoader: loader, nowMs },
  );
  assert.equal(res.status, 200);
  const data = (res.body as { data: { excursions: TradeExcursionsResult } }).data;
  assert.deepEqual(data.excursions, {
    mae_price: 5996.5,
    mfe_price: 6005,
    mae_points: -3.5,
    mfe_points: 5,
    coverage: "complete",
    basis: "entry",
    timeframe: "1m",
    source: "databento_archive",
    measured_through: "2026-11-23T15:04:00.000Z",
    bars_used: 3,
    bars_expected: 3,
    open: true,
  });
  assert.equal(archiveQueries.length, 1);
  assert.equal(archiveQueries[0].to, Date.parse(`${DAY}T15:04:00.000Z`));
});

// ---- unavailable bars (never fail the read) ------------------------------------------------------------------------

test("unavailable bars never fail the trade read (provider down, empty bars, rate limit, short hold)", async () => {
  const { commands } = setup();
  assert.equal((await commands.create("trades", makeTrade({ id: "trade-down" }))).ok, true);
  assert.equal((await commands.create("trades", makeTrade({
    id: "trade-tiny",
    entry_time: `${DAY}T15:00:10.000Z`,
    exit_time: `${DAY}T15:01:20.000Z`,
  }))).ok, true);

  // 1. Archive unavailable + provider throws -> 200 with status: "unavailable".
  const failing = makeLoader({ providerThrows: true });
  const r1 = await dispatchAgentRoute(
    { kind: "read", type: "trades", id: "trade-down", includeExcursions: true },
    commands,
    WHO,
    { candleLoader: failing.loader },
  );
  assert.equal(r1.status, 200);
  assert.deepEqual((r1.body as { data: { excursions: TradeExcursionsResult } }).data.excursions, {
    status: "unavailable",
    reason: "market_data_unavailable",
  });

  // 2. Archive and provider return zero bars -> 200 with status: "unavailable".
  const empty = makeLoader({ archiveBars: [], providerBars: [] });
  const r2 = await dispatchAgentRoute(
    { kind: "read", type: "trades", id: "trade-down", includeExcursions: true },
    commands,
    WHO,
    { candleLoader: empty.loader },
  );
  assert.equal(r2.status, 200);
  assert.deepEqual((r2.body as { data: { excursions: TradeExcursionsResult } }).data.excursions, {
    status: "unavailable",
    reason: "no_bars",
  });

  // 3. Upstream rate limited -> 200 with status: "unavailable", reason: "rate_limited".
  const limited = makeLoader({ upstreamLimit: 0 });
  const r3 = await dispatchAgentRoute(
    { kind: "read", type: "trades", id: "trade-down", includeExcursions: true },
    commands,
    WHO,
    { candleLoader: limited.loader },
  );
  assert.equal(r3.status, 200);
  assert.deepEqual((r3.body as { data: { excursions: TradeExcursionsResult } }).data.excursions, {
    status: "unavailable",
    reason: "rate_limited",
  });

  // 4. Trade held < 1 full inside bar -> 200 with status: "unavailable", reason: "no_inside_bars".
  const tiny = makeLoader({ archiveBars: [bar(0, 5999, 6001), bar(1, 5998, 6002)] });
  const r4 = await dispatchAgentRoute(
    { kind: "read", type: "trades", id: "trade-tiny", includeExcursions: true },
    commands,
    WHO,
    { candleLoader: tiny.loader },
  );
  assert.equal(r4.status, 200);
  assert.deepEqual((r4.body as { data: { excursions: TradeExcursionsResult } }).data.excursions, {
    status: "unavailable",
    reason: "no_inside_bars",
  });
  assert.equal(tiny.archiveQueries.length, 0);
});

// ---- Practice replay cursor clamping -------------------------------------------------------------------------------

test("Practice trade linked to a pass never requests or uses bars after the replay cursor", async () => {
  const { commands } = setup();
  const practiceAccount = makeAccount({
    id: "acct-prac",
    name: "Practice Sim",
    starting_balance_cents: 5_000_000,
    now: "2026-12-03T12:00:00.000Z",
    environment: "practice",
    purpose: "practice",
  });
  assert.equal((await commands.create("accounts", practiceAccount)).ok, true);

  const cursorIso = `${DAY}T15:03:00.000Z`;
  const createdIso = "2026-12-03T12:00:00.000Z";
  assert.equal((await commands.create("practice_sessions", {
    id: "pass-1",
    account_id: "acct-prac",
    market_date: DAY,
    title: "Replay pass",
    cursor_time: cursorIso,
    status: "active",
    started_at: createdIso,
    updated_at: createdIso,
  })).ok, true);

  assert.equal((await commands.create("practice_sessions", {
    id: "pass-early",
    account_id: "acct-prac",
    market_date: DAY,
    title: "Early cursor pass",
    cursor_time: `${DAY}T15:00:00.000Z`,
    status: "active",
    started_at: createdIso,
    updated_at: createdIso,
  })).ok, true);

  // Open practice trade entered at 15:00Z while wall-clock `now` is 10 days later (2026-12-03).
  assert.equal((await commands.create("trades", makeTrade({
    id: "trade-prac-open",
    account_id: "acct-prac",
    practice_session_id: "pass-1",
    status: "open",
    exit_time: null,
    exit_price: null,
  }))).ok, true);

  // Closed practice trade whose exit (15:06Z) is after the pass cursor (15:03Z).
  assert.equal((await commands.create("trades", makeTrade({
    id: "trade-prac-closed",
    account_id: "acct-prac",
    practice_session_id: "pass-1",
    exit_time: `${DAY}T15:06:00.000Z`,
  }))).ok, true);

  // Bars at minutes 3, 4, 5 have huge post-cursor spikes that MUST NEVER leak.
  const bars = [
    bar(1, 5999, 6002),
    bar(2, 5998.5, 6003),
    bar(3, 5900, 6200), // starts at 15:03 (closes at 15:04 > cursor 15:03)
    bar(4, 5850, 6250),
    bar(5, 5800, 6300),
  ];
  const wallNow = Date.parse("2026-12-03T15:00:00.000Z");

  // 1. Open practice trade clamps to cursor (15:03Z), not wallNow.
  const openEnv = makeLoader({ archiveBars: bars, nowMs: wallNow });
  const rOpen = await dispatchAgentRoute(
    { kind: "read", type: "trades", id: "trade-prac-open", includeExcursions: true },
    commands,
    WHO,
    { candleLoader: openEnv.loader, nowMs: wallNow },
  );
  assert.equal(rOpen.status, 200);
  assert.deepEqual((rOpen.body as { data: { excursions: TradeExcursionsResult } }).data.excursions, {
    mae_price: 5998.5,
    mfe_price: 6003,
    mae_points: -1.5,
    mfe_points: 3,
    coverage: "complete",
    basis: "entry",
    timeframe: "1m",
    source: "databento_archive",
    measured_through: "2026-11-23T15:03:00.000Z",
    bars_used: 2,
    bars_expected: 2,
    replay_cursor: "2026-11-23T15:03:00.000Z",
    open: true,
  });
  assert.equal(openEnv.archiveQueries.length, 1);
  assert.ok(openEnv.archiveQueries[0].to <= Date.parse(cursorIso), "must never request bars past replay cursor");

  // 2. Closed practice trade whose exit exceeds cursor clamps to cursor and reports partial coverage.
  const closedEnv = makeLoader({ archiveBars: bars, nowMs: wallNow });
  const rClosed = await dispatchAgentRoute(
    { kind: "read", type: "trades", id: "trade-prac-closed", includeExcursions: true },
    commands,
    WHO,
    { candleLoader: closedEnv.loader, nowMs: wallNow },
  );
  assert.equal(rClosed.status, 200);
  assert.deepEqual((rClosed.body as { data: { excursions: TradeExcursionsResult } }).data.excursions, {
    mae_price: 5998.5,
    mfe_price: 6003,
    mae_points: -1.5,
    mfe_points: 3,
    coverage: "partial",
    basis: "entry",
    timeframe: "1m",
    source: "databento_archive",
    measured_through: "2026-11-23T15:03:00.000Z",
    bars_used: 2,
    bars_expected: 2,
    replay_cursor: "2026-11-23T15:03:00.000Z",
  });
  assert.equal(closedEnv.archiveQueries.length, 1);
  assert.ok(closedEnv.archiveQueries[0].to <= Date.parse(cursorIso), "must never request bars past replay cursor");

  // 3. Cursor at or before entry -> unavailable without requesting bars.
  assert.equal((await commands.create("trades", makeTrade({
    id: "trade-prac-before-cursor",
    account_id: "acct-prac",
    practice_session_id: "pass-early",
    status: "open",
    exit_time: null,
    exit_price: null,
  }))).ok, true);
  const earlyEnv = makeLoader({ archiveBars: bars, nowMs: wallNow });
  const rEarly = await dispatchAgentRoute(
    { kind: "read", type: "trades", id: "trade-prac-before-cursor", includeExcursions: true },
    commands,
    WHO,
    { candleLoader: earlyEnv.loader, nowMs: wallNow },
  );
  assert.equal(rEarly.status, 200);
  assert.deepEqual((rEarly.body as { data: { excursions: TradeExcursionsResult } }).data.excursions, {
    status: "unavailable",
    reason: "before_replay_cursor",
  });
  assert.equal(earlyEnv.archiveQueries.length, 0);

  // 4. Linked pass unreadable -> fail closed without requesting bars.
  const missingPass = makeLoader({ archiveBars: bars, nowMs: wallNow });
  const unlinkedRes = await computeTradeExcursions(
    {
      ...makeTrade({ id: "trade-missing-pass", account_id: "acct-prac", practice_session_id: "pass-does-not-exist" }),
      user_id: "owner",
      yahoo_ticker: "MES=F",
      trade_style: "scalp",
      planned_target_price: null,
      key_level_price: null,
      note: "",
      review_status: "new",
      quick_tags: [],
      checklist_state: [],
      pre_trade_thesis: "",
      management_notes: "",
      post_exit_notes: "",
      flagged: false,
      take_again: null,
      take_again_at: null,
      is_sample: false,
      sparkline: [],
    } as Parameters<typeof computeTradeExcursions>[0],
    commands,
    WHO.tokenId,
    { loader: missingPass.loader, nowMs: wallNow },
  );
  assert.deepEqual(unlinkedRes, { status: "unavailable", reason: "practice_session_unavailable" });
  assert.equal(missingPass.archiveQueries.length, 0);
});

// ---- non-trade collection ignores includeExcursions ----------------------------------------------------------------

test("non-trade collection ignores includeExcursions and never calls candle loader", async () => {
  const { commands } = setup();
  const account = makeAccount({ id: "acct-1", name: "Main", starting_balance_cents: 5_000_000, now: "2026-11-25T12:00:00.000Z" });
  assert.equal((await commands.create("accounts", account)).ok, true);

  const { loader, archiveQueries, providerQueries } = makeLoader({ providerThrows: true });
  const res = await dispatchAgentRoute(
    { kind: "read", type: "accounts", id: "acct-1", includeExcursions: true },
    commands,
    WHO,
    { candleLoader: loader },
  );
  assert.equal(res.status, 200);
  assert.equal((res.body as { data: { excursions?: unknown } }).data.excursions, undefined);
  assert.equal(archiveQueries.length, 0);
  assert.equal(providerQueries.length, 0);
});
