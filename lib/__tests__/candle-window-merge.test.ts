// W24-A: one candle-window merge for both level surfaces. The agent levels path and the client trade
// chart both feed extractSessionInputsFromCandles; overlapping windows (earlier week, prior/today,
// ADR history) can deliver the same timestamp twice with different values, and the surfaces must
// collapse the copies the same way — first copy wins — or they compute different levels from
// what should be identical evidence.
import test from "node:test";
import assert from "node:assert/strict";
import { buildAgentLevels } from "../agent/levels.ts";
import type { AgentLevelsQuery, LevelsCandleSource } from "../agent/levels.ts";
import { tradeLevelReport } from "../chart-levels.ts";
import { mergeCandleWindows } from "../levels.ts";
import type { LevelCandles } from "../chart-levels.ts";
import { equityIndexSessionBounds, previousRegularSessionDate } from "../session.ts";
import type { JournalCommands } from "../commands/journal-commands.ts";
import type { Candle } from "../trades.ts";

const MIN = 60_000;
const SESSION = "2026-11-25";
const PRIOR = previousRegularSessionDate(SESSION);
const MONDAY = previousRegularSessionDate(PRIOR);
const today = equityIndexSessionBounds(SESSION);
const prior = equityIndexSessionBounds(PRIOR);
const monday = equityIndexSessionBounds(MONDAY);
// 10:15 ET on the session date, the entry/as-of for both surfaces.
const ENTRY_ISO = "2026-11-25T15:15:00.000Z";
// A bar inside the prior session whose two copies disagree: the genuine (first) copy prints 7430,
// the conflicting (later, ADR-history) copy prints 7420. PDH must read 7430 on both surfaces.
const SPIKE_TIME = prior.rthOpen + 30 * MIN;

/** One flat 1m bar per minute from `from` to `to` (exclusive). High and low a quarter point either side. */
function flat(from: number, to: number, price = 7400): Candle[] {
  const bars: Candle[] = [];
  for (let time = from; time < to; time += MIN) {
    bars.push({ time, open: price, high: price + 0.25, low: price - 0.25, close: price, volume: 100 });
  }
  return bars;
}

/** Replaces the bar at `time` (keeping its volume), or adds it when absent. */
function setBar(bars: Candle[], time: number, bar: Omit<Candle, "time" | "volume">): Candle[] {
  const others = bars.filter((item) => item.time !== time);
  return [...others, { time, volume: 100, ...bar }].sort((a, b) => a.time - b.time);
}

const mondayBars = flat(monday.open, monday.close);
const todayBars = flat(today.open, today.close);
const genuinePrior = setBar(flat(prior.open, prior.close), SPIKE_TIME, { open: 7400, high: 7430, low: 7399.75, close: 7400 });
const conflictPrior = setBar(flat(prior.open, prior.close), SPIKE_TIME, { open: 7400, high: 7420, low: 7399.75, close: 7400 });

/**
 * The agent candle source. The prior session is requested twice — first as the prior window,
 * then again as the most recent ADR-history session — and the second request delivers the
 * conflicting copy of the prior bars, exactly the overlap the merge has to collapse.
 */
function conflictingSource(): LevelsCandleSource {
  const pool: Candle[] = [...mondayBars, ...genuinePrior, ...todayBars];
  const requests = new Map<string, number>();
  return async (_symbol, from, to) => {
    const key = `${from}:${to}`;
    const seen = (requests.get(key) ?? 0) + 1;
    requests.set(key, seen);
    if (from === prior.open && to === prior.close && seen > 1) {
      return { bars: conflictPrior.filter((bar) => bar.time >= from && bar.time < to), provider: "yahoo_finance" };
    }
    return { bars: pool.filter((bar) => bar.time >= from && bar.time < to), provider: "yahoo_finance" };
  };
}

/** A command layer that only lists plans. Everything else in JournalCommands is unused by buildAgentLevels. */
function commandsWith(plans: readonly never[]): JournalCommands {
  return {
    listFiltered: async () => ({ ok: true, value: plans }),
  } as unknown as JournalCommands;
}

test("cross-surface: agent levels and client trade chart agree when overlapping windows conflict", async () => {
  const query: AgentLevelsQuery = { symbol: "MES", sessionDate: SESSION, asOfIso: ENTRY_ISO };
  const result = await buildAgentLevels(query, commandsWith([]), conflictingSource(), undefined, null);
  assert.ok(result.ok, result.ok ? "" : result.error.message);
  const agentLevels = Object.fromEntries(result.value.computed.map((level) => [level.key, level.value]));

  const asCandles = (candles: Candle[]): LevelCandles => ({ candles, baseTimeframe: "1m" });
  const report = tradeLevelReport(
    { symbol: "MES", entry_time: ENTRY_ISO },
    asCandles(genuinePrior),
    asCandles(todayBars),
    [asCandles(mondayBars)],
    [asCandles(conflictPrior)],
  );
  assert.ok(report, "client trade chart produced no level report");
  const clientLevels = Object.fromEntries(report.levels.map((level) => [level.key, level.price]));

  // The first copy wins on both surfaces: PDH is the genuine prior-window print, not the history copy's.
  assert.equal(agentLevels.pdh_globex, 7430);
  assert.equal(clientLevels.pdh_globex, 7430);
  // And the surfaces agree on every level they compute from this evidence.
  assert.deepEqual(agentLevels, clientLevels);
});

test("mergeCandleWindows: the first copy of a timestamp wins", () => {
  const first: Candle = { time: 1000, open: 10, high: 12, low: 9, close: 11, volume: 5 };
  const conflict: Candle = { ...first, high: 99 };
  const later: Candle = { time: 2000, open: 11, high: 11.5, low: 10.5, close: 11.25, volume: 7 };
  assert.deepEqual(mergeCandleWindows([[first], [conflict, later]]), [first, later]);
  // A duplicate inside one window collapses the same way.
  assert.deepEqual(mergeCandleWindows([[first, conflict]]), [first]);
});

test("mergeCandleWindows: first-supply order is preserved across windows; empty windows are inert", () => {
  const a: Candle = { time: 3000, open: 10, high: 10, low: 10, close: 10, volume: 1 };
  const b: Candle = { time: 1000, open: 10, high: 10, low: 10, close: 10, volume: 1 };
  const c: Candle = { time: 2000, open: 10, high: 10, low: 10, close: 10, volume: 1 };
  assert.deepEqual(mergeCandleWindows([[a], [], [b, c]]), [a, b, c]);
  assert.deepEqual(mergeCandleWindows([]), []);
  assert.deepEqual(mergeCandleWindows([[], []]), []);
});
