import assert from "node:assert/strict";
import { test } from "node:test";
import { readArchiveCandles, mergeArchiveAndYahoo } from "../market-data/archive.ts";
import type { ArchiveCandleRow, ArchiveClientLike, ArchiveQueryLike } from "../market-data/archive.ts";
import { observeTrade, validateTradeAgainstBars } from "../trade-bar-validation.ts";
import { deriveTrade, fromLegacy, stopAtExit } from "../trade-document.ts";
import { buildMarks } from "../trade-marks.ts";
import type { FlagMark, ZoneMark } from "../trade-marks.ts";
import { calculateExitEfficiency } from "../exit-efficiency.ts";
import { excursions, isScratch, normalizeTrade, riskMultiple, tradePnl, tradePoints } from "../trades.ts";

/** Excursion values without the basis label: cross-path agreement is a claim about the numbers;
 *  the basis is pinned separately (entry for `excursions()`, all_fills for `observeTrade`). */
const excursionValues = (e: { maePrice: number; mfePrice: number; coverage: string } | null) =>
  e ? { maePrice: e.maePrice, mfePrice: e.mfePrice, coverage: e.coverage } : null;
import type { Candle, TradeRecord } from "../trades.ts";
import { buildBackup, parseBackupFile } from "../journal-backup.ts";
import { dayStats, runningStats } from "../selectors.ts";
import { formatMoney, formatPrice, formatR } from "../format.ts";
import { formatDateTime } from "../time.ts";
import { rStripInputFromTrade } from "../rstrip.ts";
import { resolveRSize, resultR, riskCents, riskComparison, riskR, sizeContractsAtLeast } from "../r-size.ts";
import { shareCardContent } from "../shareCard.ts";
import { buildDayCardData } from "../day-card.ts";
import { describeTrade } from "../describe.ts";
import { dispatchAgentRoute } from "../agent/dispatch.ts";
import type { AgentWho, TradeDerived } from "../agent/dispatch.ts";
import { createJournalCommands } from "../commands/journal-commands.ts";
import { createLocalAdapter, createMemoryCandleStore, createMemoryKeyValueStore } from "../persistence/local-adapter.ts";

const minute = 60_000;
const bar = (time: number, price: number, volume = 1): Candle => ({ time, open: price, high: price + 1, low: price - 1, close: price, volume });

function archiveRow(time: number, source: string, price: number) {
  return { symbol: "MES=F", timeframe: "1m", ts: new Date(time).toISOString(), open: price, high: price + 1, low: price - 1, close: price, volume: 5, source };
}

function archiveClient(rows: ArchiveCandleRow[]): ArchiveClientLike {
  const query: ArchiveQueryLike = {
    select: () => query, in: () => query, eq: () => query, gte: () => query, lte: () => query,
    lt: () => query, order: () => query, range: () => query,
    then: (resolve, reject) => Promise.resolve({ data: rows, error: null }).then(resolve, reject),
  };
  return { from: () => ({ select: () => query }) };
}

test("archive source precedence is deterministic at overlapping timestamps", async () => {
  const time = Date.parse("2026-11-23T15:00:00Z");
  const parsed = await readArchiveCandles({ symbol: "MES", timeframe: "1m", from: new Date(time), to: new Date(time) }, { client: archiveClient([
    archiveRow(time, "yahoo", 7000),
    archiveRow(time, "databento", 7001),
    archiveRow(time, "yahoo", 7002),
  ]) });
  assert.ok(parsed);
  assert.deepEqual(parsed.sources, ["databento"]);
  assert.equal(parsed.candles[0].open, 7001);

  const archive = [bar(time, 7100)];
  const yahoo = [bar(time, 7000), bar(time + minute, 7002)];
  assert.deepEqual(mergeArchiveAndYahoo(archive, yahoo), [archive[0], yahoo[1]]);
});

test("partial-session evidence stays partial and unavailable measurements stay null", () => {
  const entry = Date.parse("2026-11-23T15:00:00Z");
  const exit = entry + 4 * minute;
  const trade = normalizeTrade({ id: "partial-truth", symbol: "MES", direction: "LONG", quantity: 1,
    entry_time: new Date(entry).toISOString(), exit_time: new Date(exit).toISOString(),
    entry_price: 7000, exit_price: 7001, stop_loss_price: 6995 });
  const sparse = [bar(entry, 7000), bar(entry + 2 * minute, 7001), bar(exit, 7001)];

  const validation = validateTradeAgainstBars(trade, sparse);
  assert.equal(validation.coverage, "partial");
  const measured = excursions(trade, sparse);
  assert.ok(measured);
  assert.equal(measured.coverage, "partial");
  assert.notEqual(measured.maePrice, 0);
  assert.notEqual(measured.mfePrice, 0);

  const missing = validateTradeAgainstBars(trade, []);
  assert.equal(missing.coverage, "missing");
  assert.equal(excursions(trade, []), null);
  assert.equal(tradePnl(trade), 5);
  assert.equal(dayStats([trade]).gross, 5);
  assert.equal(runningStats([trade], "2026-11-24T00:00:00Z").overall.grossPnl, 5);
});

test("money and timestamps retain the same underlying trade identity across journal and display", () => {
  const trade = normalizeTrade({ id: "identity", symbol: "MES", direction: "LONG", quantity: 2,
    entry_time: "2026-11-23T15:00:00Z", exit_time: "2026-11-23T15:05:00Z",
    entry_price: 7000, exit_price: 7001, stop_loss_price: 6995 });
  const parsed = parseBackupFile(JSON.stringify(buildBackup([trade])));
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  const restored = parsed.trades[0];
  assert.equal(restored.entry_time, trade.entry_time);
  assert.equal(restored.exit_time, trade.exit_time);
  assert.equal(tradePnl(restored), 10);
  assert.equal(formatMoney(tradePnl(restored)), "+$10.00");
  assert.equal(formatPrice(restored.entry_price, restored.symbol), "7000.00");
  assert.equal(formatDateTime(restored.entry_time, "UTC"), "Nov 23, 15:00 UTC");
  assert.equal(dayStats([restored]).gross, runningStats([restored], "2026-11-24T00:00:00Z").overall.grossPnl);
});

test("BF-2: candle excursions agree across record and ledger paths when execution exceeds the measured range", () => {
  const entry = Date.parse("2026-11-23T15:00:00Z");
  const exit = entry + 3 * minute;
  for (const [direction, exitPrice, maePrice, mfePrice] of [
    ["LONG", 120, 99, 105], ["LONG", 80, 99, 105], ["SHORT", 80, 105, 99],
  ] as const) {
    const trade = normalizeTrade({ id: "bf-2", symbol: "MES", direction, quantity: 1,
      entry_time: new Date(entry).toISOString(), exit_time: new Date(exit).toISOString(),
      entry_price: 100, exit_price: exitPrice });
    const candles = [bar(entry, 100), bar(entry + minute, 100), bar(entry + 2 * minute, 104), bar(exit, exitPrice)];
    const ledger = deriveTrade(fromLegacy(trade));
    const measured = excursions(trade, candles);
    assert.deepEqual(measured, { maePrice, mfePrice, coverage: "complete", basis: "entry" });
    const observed = observeTrade(ledger, candles);
    assert.deepEqual(excursionValues(observed.excursions), excursionValues(measured));
    assert.equal(measured?.basis, "entry");
    assert.equal(observed.excursions?.basis, "all_fills");
    assert.equal(observeTrade(ledger, [candles[0], candles[3]]).excursions, null);
    const strip = rStripInputFromTrade(trade, measured);
    assert.deepEqual([strip.exit, strip.maePrice, strip.mfePrice], [exitPrice, maePrice, mfePrice]);
    if (direction === "LONG" && exitPrice === 120) {
      assert.equal(tradePoints(trade), 20);
      const efficiency = calculateExitEfficiency(trade, mfePrice - trade.entry_price);
      assert.equal(efficiency?.realizedPoints, 20);
      assert.equal(efficiency?.mfePoints, 5);
      assert.equal(efficiency?.efficiencyPercent, null);
      assert.match(efficiency?.summary ?? "", /candles showed/);
    }
  }
});

// ---- RM-E5: Full consumer matrix across the 6 canonical edge cases (Blueprint §3.2) ----

const DAY = "2026-11-23";
const NOW = "2026-11-24T12:00:00Z";
const WHO: AgentWho = { userId: "demo-owner", tokenId: "tok-cross-surface", scopes: ["read"] };

function near(actual: number | null | undefined, expected: number, eps = 1e-9) {
  assert.ok(actual != null && Math.abs(actual - expected) < eps, `expected ${expected}, got ${actual}`);
}

function makeBars(startIso: string, count: number, range: (offset: number) => [low: number, high: number, close?: number]): Candle[] {
  const start = Date.parse(startIso);
  return Array.from({ length: count }, (_, offset) => {
    const [low, high, c] = range(offset);
    const close = c ?? (low + high) / 2;
    return { time: start + offset * minute, open: (low + high) / 2, high, low, close, volume: 100 };
  });
}

async function derivedViaAgentApi(trade: TradeRecord): Promise<TradeDerived> {
  const store = createMemoryKeyValueStore();
  const adapter = createLocalAdapter({ kind: "mock", store, candles: createMemoryCandleStore() });
  const commands = createJournalCommands(adapter.repositories);
  const created = await commands.create("trades", trade);
  assert.equal(created.ok, true, created.ok ? "" : created.error.message);
  const res = await dispatchAgentRoute({ kind: "read", type: "trades", id: trade.id, includeDerived: true }, commands, WHO);
  assert.equal(res.status, 200);
  return (res.body as { data: { derived: TradeDerived } }).data.derived;
}

test("RM-E5 (1): $300 fixed 1R with whole-micro Math.ceil overshoot (8 MES on 8-pt stop = $320 / 1.07R)", async () => {
  const sized = sizeContractsAtLeast(30_000, 32, "MES");
  assert.deepEqual(sized, { contracts: 8, actualRiskCents: 32_000, overshootCents: 2_000 });

  const trade = normalizeTrade({
    id: "rm-e5-ceil",
    symbol: "MES",
    direction: "LONG",
    quantity: sized!.contracts,
    entry_time: `${DAY}T15:00:00Z`,
    exit_time: `${DAY}T15:05:00Z`,
    entry_price: 7000,
    exit_price: 7016,
    initial_stop_price: 6992,
    initial_stop_set_at: `${DAY}T15:00:00Z`,
    stop_loss_price: 6992,
    planned_target_price: 7016,
    r_size_cents: 30_000,
    stated_risk_r: 1,
  });
  const bars = makeBars(`${DAY}T15:00:00Z`, 6, (offset) => (offset === 0 ? [6999, 7001, 7000] : offset === 5 ? [7014, 7017, 7016] : [6995, 7012]));
  const expectedResultR = 64_000 / 30_000;
  const expectedRiskR = 32_000 / 30_000;

  assert.equal(riskCents(trade), 32_000);
  near(riskR(trade, resolveRSize(trade)), expectedRiskR);
  assert.equal(formatR(expectedRiskR), "+1.1R");
  assert.equal(riskComparison(trade, 30_000).differs, false);
  assert.equal(tradePnl(trade), 640);
  near(resultR(trade, 30_000), expectedResultR);
  assert.equal(riskMultiple(trade), 2);

  const derived = deriveTrade(fromLegacy(trade));
  assert.equal(derived.pnl_cents, 64_000);
  assert.equal(derived.initial_risk_cents, 32_000);
  assert.equal(derived.r_multiple, 2);
  assert.equal(derived.points, 16);

  const observed = observeTrade(derived, bars, 1);
  assert.equal(observed.coverage, "complete");
  assert.deepEqual(observed.findings, []);
  assert.deepEqual(excursionValues(observed.excursions), excursionValues(excursions(trade, bars, 1)));

  const marks = buildMarks(derived, observed, "1m", "medium", false, { candleTimes: bars.map((b) => b.time) });
  const actualZone = marks.find((m): m is ZoneMark => m.kind === "zone" && m.layer === "actual");
  assert.ok(actualZone && actualZone.p0 === 7000 && actualZone.p1 === 7016 && actualZone.tone === "profit");

  const ds = dayStats([trade]);
  assert.equal(ds.gross, 640);
  near(ds.netR, expectedResultR);
  const rs = runningStats([trade], NOW).overall;
  assert.equal(rs.grossPnl, 640);
  near(rs.totalR, expectedResultR);

  assert.equal(shareCardContent(trade, "UTC", true).heroResult, formatR(expectedResultR));
  const dayCard = buildDayCardData(DAY, [trade], false);
  assert.equal(dayCard.netMoney, 640);
  near(dayCard.netR, expectedResultR);
  assert.equal(dayCard.trades[0].formattedR, formatR(expectedResultR));
  assert.match(describeTrade(trade, "UTC", false), /plus 2\.13 R/);

  const apiDerived = await derivedViaAgentApi(trade);
  assert.equal(apiDerived.pnl_cents, 64_000);
  near(apiDerived.result_r, expectedResultR);
  assert.equal(apiDerived.risk_cents, 32_000);
  near(apiDerived.risk_r, expectedRiskR);
  assert.equal(apiDerived.r_size_cents, 30_000);
});

test("RM-E5 (2): fill matched within ±5m to a 1m bar open excludes that bar's range from sequenced MAE/MFE", async () => {
  // Entry logged at 15:01 (bar [7001, 7002] does not hold 7000); matches 15:00 ([6990, 7010]) within ±5m.
  const trade = normalizeTrade({
    id: "rm-e5-shifted",
    symbol: "MES",
    direction: "LONG",
    quantity: 1,
    entry_time: `${DAY}T15:01:00Z`,
    exit_time: `${DAY}T15:05:00Z`,
    entry_price: 7000,
    exit_price: 7004,
    initial_stop_price: 6995,
    initial_stop_set_at: `${DAY}T15:01:00Z`,
    stop_loss_price: 6995,
    r_size_cents: 30_000,
  });
  const bars = makeBars(`${DAY}T15:00:00Z`, 6, (offset) => {
    if (offset === 0) return [6990, 7010, 7000]; // matched entry bar: crosses 6995 stop & 7004 exit
    if (offset === 1) return [7001, 7002, 7001.5]; // stated entry bar
    if (offset === 2) return [7002, 7003, 7002.5];
    if (offset === 3) return [6998, 7003, 7001]; // lowest inside bar
    if (offset === 4) return [6999, 7004, 7003.5]; // highest inside bar
    return [7003, 7005, 7004]; // exit bar
  });

  const derived = deriveTrade(fromLegacy(trade));
  const observed = observeTrade(derived, bars, 1);
  assert.equal(observed.entryBarPassedStop, true);
  assert.equal(observed.findings.some((f) => f.code === "stop_traded_through"), false);
  assert.equal(observed.findings.filter((f) => f.code === "fill_time_shifted").length, 1);
  // Sequenced MAE/MFE comes strictly from bars after 15:00 (15:01..15:04), never admitting 15:00's [6990, 7010].
  assert.deepEqual(observed.excursions, { maePrice: 6998, mfePrice: 7004, coverage: "complete", basis: "all_fills" });

  // When entry_time equals the matched bar open (15:00), direct excursions() agrees identically.
  assert.deepEqual(excursionValues(excursions({ ...trade, entry_time: `${DAY}T15:00:00Z` }, bars, 1)), excursionValues(observed.excursions));

  const marks = buildMarks(derived, observed, "1m", "medium", false, { candleTimes: bars.map((b) => b.time) });
  const entryFlag = marks.find((m): m is FlagMark => m.kind === "flag" && m.shape === "arrow_up");
  assert.equal(entryFlag?.t, Date.parse(`${DAY}T15:00:00Z`));
  assert.equal(entryFlag?.approximate, true);

  const expectedR = 2_000 / 30_000;
  assert.equal(derived.pnl_cents, 2_000);
  assert.equal(dayStats([trade]).gross, 20);
  near(runningStats([trade], NOW).overall.totalR, expectedR);
  assert.equal(shareCardContent(trade, "UTC", true).heroResult, formatR(expectedR));
  assert.equal(buildDayCardData(DAY, [trade], false).trades[0].formattedR, formatR(expectedR));
  assert.match(describeTrade(trade, "UTC", false), /plus 0\.07 R/);
  const apiDerived = await derivedViaAgentApi(trade);
  assert.equal(apiDerived.pnl_cents, 2_000);
  near(apiDerived.result_r, expectedR);
});

test("RM-E5 (3): timed and untimed stop moves preserve initial risk across every surface", async () => {
  const bars = makeBars(`${DAY}T15:00:00Z`, 6, (offset) =>
    offset === 0
      ? [6999, 7001, 7000]
      : offset === 3 || offset === 4
        ? [7001.25, 7003, 7002]
        : offset === 5
          ? [7001, 7003, 7002]
          : [7000, 7003, 7002]);
  const candleTimes = bars.map((b) => b.time);

  const timed = normalizeTrade({
    id: "rm-e5-timed-stop",
    symbol: "MES",
    direction: "LONG",
    quantity: 1,
    entry_time: `${DAY}T15:00:00Z`,
    exit_time: `${DAY}T15:05:00Z`,
    entry_price: 7000,
    exit_price: 7001,
    initial_stop_price: 6995,
    initial_stop_set_at: `${DAY}T15:00:00Z`,
    stop_loss_price: 7001,
    stop_moves: [{ price: 7001, time: `${DAY}T15:03:00Z` }],
    r_size_cents: 30_000,
  });
  const timedDerived = deriveTrade(fromLegacy(timed));
  assert.equal(timedDerived.initial_risk_cents, 2_500);
  assert.equal(timedDerived.stop_path.length, 2);
  assert.equal(timedDerived.stop_path[1].basis, "stated");
  const timedObserved = observeTrade(timedDerived, bars, 1);
  assert.deepEqual(timedObserved.findings, []);
  const timedMarks = buildMarks(timedDerived, timedObserved, "1m", "high", false, { candleTimes });
  assert.ok(timedMarks.some((m) => m.kind === "flag" && m.t === Date.parse(`${DAY}T15:03:00Z`) && m.price === 7001));

  const untimed = normalizeTrade({
    id: "rm-e5-untimed-stop",
    symbol: "MES",
    direction: "LONG",
    quantity: 1,
    entry_time: `${DAY}T15:00:00Z`,
    exit_time: `${DAY}T15:05:00Z`,
    entry_price: 7000,
    exit_price: 7002,
    initial_stop_price: 6995,
    initial_stop_set_at: `${DAY}T15:00:00Z`,
    stop_loss_price: 7002,
    stop_moves: [],
    r_size_cents: 30_000,
  });
  const untimedDerived = deriveTrade(fromLegacy(untimed));
  assert.equal(untimedDerived.initial_risk_cents, 2_500);
  assert.equal(untimedDerived.stop_path[1].basis, "untimed");
  assert.equal(stopAtExit(untimedDerived)?.price, 7002);
  const untimedObserved = observeTrade(untimedDerived, bars, 1);
  assert.deepEqual(untimedObserved.findings, []);
  const untimedMarks = buildMarks(untimedDerived, untimedObserved, "1m", "medium", false, { candleTimes });
  assert.ok(untimedMarks.some((m) => m.kind === "flag" && m.text === "moved · time?"));

  for (const [trade, derived, observed, cents, expectedR] of [
    [timed, timedDerived, timedObserved, 500, 500 / 30_000],
    [untimed, untimedDerived, untimedObserved, 1_000, 1_000 / 30_000],
  ] as const) {
    assert.deepEqual(excursionValues(observed.excursions), excursionValues(excursions(trade, bars, 1)));
    assert.equal(derived.pnl_cents, cents);
    assert.equal(dayStats([trade]).gross, cents / 100);
    near(runningStats([trade], NOW).overall.totalR, expectedR);
    assert.equal(shareCardContent(trade, "UTC", true).heroResult, formatR(expectedR));
    near(buildDayCardData(DAY, [trade], false).netR, expectedR);
    assert.match(describeTrade(trade, "UTC", false), new RegExp(`plus ${expectedR.toFixed(2).replace(".", "\\.")} R`));
    const api = await derivedViaAgentApi(trade);
    assert.equal(api.pnl_cents, cents);
    assert.equal(api.risk_cents, 2_500);
    near(api.risk_r, 2_500 / 30_000);
    near(api.result_r, expectedR);
  }
});

test("RM-E5 (4): multi-lot partial exits reconcile across all surfaces", async () => {
  const trade = normalizeTrade({
    id: "rm-e5-partials",
    symbol: "MES",
    direction: "LONG",
    quantity: 2,
    entry_time: `${DAY}T15:00:00Z`,
    exit_time: `${DAY}T15:05:00Z`,
    entry_price: 7000,
    exit_price: 7010,
    initial_stop_price: 6995,
    initial_stop_set_at: `${DAY}T15:00:00Z`,
    stop_loss_price: 6995,
    partial_targets: [
      { key: "t1", price: 7005, qty: 1 },
      { key: "t2", price: 7010, qty: 1 },
    ],
    partial_exits: [
      { time: `${DAY}T15:02:00Z`, price: 7005, qty: 1, reason: "target", targetKey: "t1" },
      { time: `${DAY}T15:05:00Z`, price: 7010, qty: 1, reason: "target", targetKey: "t2" },
    ],
    r_size_cents: 30_000,
  });
  const bars = makeBars(`${DAY}T15:00:00Z`, 6, (offset) =>
    offset === 0 ? [6999, 7001, 7000] : offset === 2 ? [7003, 7006, 7005] : offset === 5 ? [7008, 7011, 7010] : [6998, 7008]);

  const derived = deriveTrade(fromLegacy(trade));
  assert.equal(derived.pnl_cents, 7_500);
  assert.equal(derived.points, 7.5);
  assert.equal(derived.initial_risk_cents, 5_000);
  assert.equal(derived.r_multiple, 1.5);
  assert.equal(derived.closed_lots.length, 2);

  const observed = observeTrade(derived, bars, 1);
  assert.deepEqual(excursionValues(observed.excursions), excursionValues(excursions(trade, bars, 1)));
  const marks = buildMarks(derived, observed, "1m", "medium", false, { candleTimes: bars.map((b) => b.time) });
  const lotZones = marks.filter((m): m is ZoneMark => m.kind === "zone" && m.layer === "actual");
  assert.equal(lotZones.length, 2);
  assert.ok(lotZones.every((z) => z.opacityMultiplier === 0.5));

  assert.equal(tradePnl(trade), 75);
  assert.equal(tradePoints(trade), 7.5);
  assert.equal(dayStats([trade]).gross, 75);
  assert.equal(dayStats([trade]).netR, 0.25);
  assert.equal(runningStats([trade], NOW).overall.totalR, 0.25);
  assert.equal(shareCardContent(trade, "UTC", true).heroResult, formatR(0.25));
  const dayCard = buildDayCardData(DAY, [trade], false);
  assert.equal(dayCard.netMoney, 75);
  assert.equal(dayCard.netPoints, 7.5);
  assert.equal(dayCard.netR, 0.25);
  assert.match(describeTrade(trade, "UTC", false), /plus 0\.25 R/);

  const apiDerived = await derivedViaAgentApi(trade);
  assert.equal(apiDerived.pnl_cents, 7_500);
  assert.equal(apiDerived.result_r, 0.25);
  assert.equal(apiDerived.risk_cents, 5_000);
  near(apiDerived.risk_r, 5_000 / 30_000);
});

test("RM-E5 (5): scratch trade within max(0.1R, 2 ticks) agrees across ledger, marks, and money surfaces", async () => {
  // 10-pt stop (40 ticks): 0.1 * 40 = 4 ticks > 2 ticks; +3 ticks (+$3.75) is a scratch.
  const trade = normalizeTrade({
    id: "rm-e5-scratch",
    symbol: "MES",
    direction: "LONG",
    quantity: 1,
    entry_time: `${DAY}T15:00:00Z`,
    exit_time: `${DAY}T15:04:00Z`,
    entry_price: 7000,
    exit_price: 7000.75,
    initial_stop_price: 6990,
    initial_stop_set_at: `${DAY}T15:00:00Z`,
    stop_loss_price: 6990,
    r_size_cents: 30_000,
  });
  const bars = makeBars(`${DAY}T15:00:00Z`, 5, () => [6999, 7002, 7000.75]);

  assert.equal(isScratch(trade), true);
  const derived = deriveTrade(fromLegacy(trade));
  assert.equal(derived.is_scratch, true);
  assert.equal(derived.outcome, "scratch");
  assert.equal(derived.pnl_cents, 375);

  const observed = observeTrade(derived, bars, 1);
  assert.deepEqual(excursionValues(observed.excursions), excursionValues(excursions(trade, bars, 1)));
  const marks = buildMarks(derived, observed, "1m", "medium", false, { candleTimes: bars.map((b) => b.time) });
  assert.ok(marks.some((m) => m.kind === "segment" && m.layer === "actual" && m.tone === "neutral" && m.p0 === 7000 && m.p1 === 7000));
  assert.ok(marks.some((m) => m.kind === "flag" && m.text === "BE" && m.tone === "neutral"));

  const expectedR = 375 / 30_000;
  assert.equal(dayStats([trade]).gross, 3.75);
  near(runningStats([trade], NOW).overall.totalR, expectedR);
  assert.equal(shareCardContent(trade, "UTC", true).heroResult, formatR(expectedR));
  assert.equal(buildDayCardData(DAY, [trade], false).netMoney, 3.75);
  assert.match(describeTrade(trade, "UTC", false), /plus 0\.01 R/);

  const apiDerived = await derivedViaAgentApi(trade);
  assert.equal(apiDerived.pnl_cents, 375);
  near(apiDerived.result_r, expectedR);
  assert.equal(apiDerived.risk_cents, 5_000);
});

test("RM-E5 (6): open trade keeps money and Result R null (OD-38) while preserving initial risk", async () => {
  const trade = normalizeTrade({
    id: "rm-e5-open",
    symbol: "MES",
    direction: "LONG",
    quantity: 2,
    status: "open",
    entry_time: `${DAY}T15:00:00Z`,
    exit_time: null,
    entry_price: 7000,
    exit_price: null,
    initial_stop_price: 6995,
    initial_stop_set_at: `${DAY}T15:00:00Z`,
    stop_loss_price: 6995,
    planned_target_price: 7010,
    r_size_cents: 30_000,
  });
  const bars = makeBars(`${DAY}T15:00:00Z`, 4, () => [6998, 7004, 7002]);

  assert.equal(tradePnl(trade), null);
  assert.equal(resultR(trade, 30_000), null);
  assert.equal(excursions(trade, bars, 1), null);

  const derived = deriveTrade(fromLegacy(trade));
  assert.equal(derived.status, "open");
  assert.equal(derived.pnl_cents, null);
  assert.equal(derived.r_multiple, null);
  assert.equal(derived.initial_risk_cents, 5_000);

  const observed = observeTrade(derived, bars, 1);
  assert.equal(observed.excursions, null);
  const marks = buildMarks(derived, observed, "1m", "medium", false, { candleTimes: bars.map((b) => b.time) });
  assert.equal(marks.some((m) => m.kind === "zone" && m.layer === "actual"), false);
  assert.ok(marks.some((m) => m.kind === "zone" && m.layer === "plan"));

  const ds = dayStats([trade]);
  assert.equal(ds.openCount, 1);
  assert.equal(ds.pricedCount, 0);
  assert.equal(ds.gross, 0);
  assert.equal(ds.netR, null);

  const rs = runningStats([trade], NOW);
  assert.equal(rs.excludedOpenCount, 1);
  assert.equal(rs.overall.tradeCount, 0);
  assert.equal(rs.overall.totalR, null);

  assert.equal(shareCardContent(trade, "UTC", true).heroResult, "OPEN");
  const dayCard = buildDayCardData(DAY, [trade], false);
  assert.equal(dayCard.openTradeCount, 1);
  assert.equal(dayCard.closedTradeCount, 0);
  assert.equal(dayCard.netR, null);
  assert.equal(dayCard.trades[0].formattedR, "OPEN");
  assert.match(describeTrade(trade, "UTC", false), /still open, no result yet/);

  const apiDerived = await derivedViaAgentApi(trade);
  assert.equal(apiDerived.pnl_cents, null);
  assert.equal(apiDerived.result_r, null);
  assert.equal(apiDerived.hold_seconds, null);
  assert.equal(apiDerived.risk_cents, 5_000);
  near(apiDerived.risk_r, 5_000 / 30_000);
});
