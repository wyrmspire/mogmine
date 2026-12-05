// Wave 22: stopPath (M4) — the stop-move eye. Reconstructs a trade's stop path from the stops on
// record only and measures price against each epoch's working stop. The honesty rules under test:
// a missing stop is refused by name (Wave 19 pattern); zero recorded moves is NOT a refusal — the
// facts are reported against the initial stop and the gap is named; unrecorded moves are never
// inferred; a move at the exit opens a terminal epoch with nothing measured against it.
// Wave 27: a gap in the bars breaks a threat run (episodes never join across unobserved
// minutes), and bars that end before the trade's exit are counted and named as an
// unmeasured tail instead of being silently absorbed.
import test from "node:test";
import assert from "node:assert/strict";
import { executeSkills } from "../strategy-lab/execute.ts";
import type { TradeEvidence } from "../strategy-lab/execute.ts";
import { getSkill, listSkills } from "../strategy-lab/registry.ts";
import { buildBarSeries } from "../strategy-lab/series.ts";
import { measureStopPath, stopPath } from "../strategy-lab/skills/stop-path.ts";
import type { StopPathRequest, StopPathResult } from "../strategy-lab/skills/stop-path.ts";
import type { BarSeries, LabStopMove, LevelBook, SkillContext, SourceBar, Value } from "../strategy-lab/types.ts";

// Prices are MES (tick 0.25, $5 per point). T0 is 10:00 America/New_York on 13 Jul 2026.
const BAR_MS = 60_000;
const T0 = Date.parse("2026-07-13T14:00:00Z");
const SPEC = { symbol: "MES", tickSize: 0.25, pointValueUsd: 5 };

type Row = [open: number, high: number, low: number, close: number];

function seriesOf(rows: readonly Row[], start = T0): BarSeries {
  return buildBarSeries("MES", rows.map(([open, high, low, close], n) => ({
    time: start + n * BAR_MS, open, high, low, close, volume: 1000,
  })));
}

function seriesAt(entries: readonly (readonly [number, Row])[]): BarSeries {
  const bars: SourceBar[] = entries.map(([minute, [open, high, low, close]]) => ({
    time: T0 + minute * BAR_MS, open, high, low, close, volume: 1000,
  }));
  return buildBarSeries("MES", bars);
}

function emptyBook(asOf: number): LevelBook {
  return { asOf, levels: [], byKey: new Map() };
}

function ctxFor(
  series: BarSeries, i: number, params: Record<string, Value>,
  stopMoves?: readonly LabStopMove[], recorded?: { entryMs: number; entryPrice: number },
): SkillContext {
  return {
    series, i, params, spec: SPEC, rSizeUsd: 300, levels: emptyBook(0),
    ...(stopMoves !== undefined ? { stopMoves } : {}),
    ...(recorded !== undefined ? { entryMs: recorded.entryMs, entryPrice: recorded.entryPrice } : {}),
  };
}

function reportOf(result: StopPathResult) {
  if (!result.ok) assert.fail(result.detail);
  return result.report;
}

function near(actual: number, expected: number, message = "") {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${message} expected ${expected}, got ${actual}`);
}

const ENTRY_BAR: Row = [100, 100.25, 99.75, 100]; // trigger bar: closes at 100.00

test("registry: stopPath@1 is registered as an after-entry measure", () => {
  assert.equal(getSkill("stopPath@1")?.meta.id, "stopPath");
  assert.equal(getSkill("stopPath@1")?.meta.kind, "measure");
  assert.equal(getSkill("stopPath@1")?.meta.knownAt, "after-entry");
  assert.ok(listSkills().some((meta) => meta.id === "stopPath"));
});

test("long, no recorded moves: facts against the initial stop, and the gap is named, not refused", () => {
  const series = seriesOf([
    ENTRY_BAR,
    [100, 100.5, 99.5, 100.25],
    [100.25, 101, 100, 100.75],
    [100.75, 101.25, 100.5, 101],
  ]);
  const out = stopPath.compute(ctxFor(series, 0, { side: "long", stop: 99 }, []));
  if (!out.ok) assert.fail(out.detail);
  assert.equal(out.values.epochs, 1);
  assert.equal(out.values.recordedMoves, 0);
  assert.equal(out.values.initialStop, 99);
  assert.equal(out.values.finalStop, 99);
  near(out.values.minDistancePoints as number, 0.5);
  assert.equal(out.values.minDistanceAt, T0 + 2 * BAR_MS);
  assert.equal(out.values.stopTouched, false);
  assert.equal(out.values.threatenedMinutes, 3);
  assert.equal(out.values.threatEpisodes, 1);
  assert.equal(out.values.breakevenCrossed, false);
  assert.equal(out.values.breakevenCrossAt, null);
  near(out.values.mfePoints as number, 1.25);
  near(out.values.maePoints as number, -0.5);
  assert.equal(out.values.barsUsed, 3);
  assert.equal(out.values.barsExpected, 3);
  assert.equal(out.values.measuredThrough, T0 + 4 * BAR_MS);
  assert.ok(out.notes?.some((n) => n.includes("No stop moves are recorded")), "the recording gap is named in words");
});

test("short: the mirror image measures distance to the stop from the highs", () => {
  const series = seriesOf([
    ENTRY_BAR,
    [100, 100.5, 99.5, 99.75], // high 100.5 comes within 0.5 of the 101 stop; low 99.5 is +0.5 MFE
    [99.75, 100, 99, 99.25],
  ]);
  const request: StopPathRequest = { side: "short", stop: 101, threatPoints: 2, moves: [] };
  const report = reportOf(measureStopPath(series, 0, request, SPEC));
  near(report.minDistancePoints, 0.5);
  near(report.mfePoints, 1);
  near(report.maePoints, -0.5);
  assert.equal(report.threatenedMinutes, 2);
  assert.equal(report.stopTouched, false);
});

test("missing, zero and negative stops are refused by name, in preflight and compute", () => {
  const series = seriesOf([ENTRY_BAR, [100, 100.5, 99.5, 100.25]]);
  const paramSets: Record<string, Value>[] = [{ side: "long" }, { side: "long", stop: 0 }, { side: "long", stop: -5 }];
  for (const params of paramSets) {
    const ctx = ctxFor(series, 0, params, []);
    const pre = stopPath.preflight(ctx);
    assert.equal(pre.ok, false);
    if (!pre.ok) assert.match(pre.detail, /Missing stop price: stopPath requires a positive stop price\./);
    const out = stopPath.compute(ctx);
    assert.equal(out.ok, false);
    if (!out.ok) assert.equal(out.reason, "bad-params");
  }
});

test("a stop ahead of the entry, or off the tick grid, is refused", () => {
  const series = seriesOf([ENTRY_BAR, [100, 100.5, 99.5, 100.25]]);
  for (const stop of [100.5, 99.1]) {
    const out = stopPath.compute(ctxFor(series, 0, { side: "long", stop }, []));
    assert.equal(out.ok, false);
    if (!out.ok) assert.match(out.detail, /Stop must sit behind the entry, on the tick grid\./);
  }
});

test("multi-move path: epochs follow the recorded stops, and the breakeven cross is the move that made it", () => {
  const series = seriesOf([
    ENTRY_BAR,
    [100, 100.5, 99.5, 100.25], // epoch 1 (stop 99): closest 0.5
    [100.25, 100.75, 100, 100.5], // epoch 1: closest 1.0
    [100.5, 100.75, 99.75, 100.5], // epoch 2 (stop 99.5): closest 0.25
    [100.5, 101, 100.25, 100.75], // epoch 2: closest 0.75
    [100.75, 101.25, 100.5, 101], // epoch 3 (stop 100.25): closest 0.25
  ]);
  const moves: LabStopMove[] = [
    { atMs: T0 + 3 * BAR_MS, price: 99.5 },
    { atMs: T0 + 5 * BAR_MS, price: 100.25 },
  ];
  const out = stopPath.compute(ctxFor(series, 0, { side: "long", stop: 99 }, moves));
  if (!out.ok) assert.fail(out.detail);
  assert.equal(out.values.epochs, 3);
  assert.equal(out.values.recordedMoves, 2);
  assert.equal(out.values.finalStop, 100.25);
  near(out.values.minDistancePoints as number, 0.25, "the global closest approach is measured against epoch 2's stop");
  assert.equal(out.values.minDistanceAt, T0 + 4 * BAR_MS);
  assert.equal(out.values.breakevenCrossed, true);
  assert.equal(out.values.breakevenCrossAt, T0 + 5 * BAR_MS);
  near(out.values.mfePoints as number, 1.25);
  assert.equal(out.values.threatenedMinutes, 5);

  const report = reportOf(measureStopPath(series, 0, { side: "long", stop: 99, threatPoints: 2, moves }, SPEC));
  assert.deepEqual(report.epochs.map((e) => e.stop), [99, 99.5, 100.25]);
  assert.deepEqual(report.epochs.map((e) => e.bars), [2, 2, 1]);
  assert.deepEqual(report.epochs.map((e) => e.moveNumber), [null, 1, 2]);
  assert.ok(out.notes?.some((n) => n.includes("recorded move #1")));
  assert.ok(out.notes?.some((n) => n.includes("recorded move #2")));
});

test("a move recorded at the exit opens a terminal epoch with nothing measured against it", () => {
  const series = seriesOf([
    ENTRY_BAR,
    [100, 100.5, 100, 100.25],
    [100.25, 100.75, 100.25, 100.5],
  ]);
  const moves: LabStopMove[] = [{ atMs: T0 + 3 * BAR_MS, price: 100.75 }]; // at the last bar's close
  const out = stopPath.compute(ctxFor(series, 0, { side: "long", stop: 99 }, moves));
  if (!out.ok) assert.fail(out.detail);
  assert.equal(out.values.epochs, 2);
  assert.equal(out.values.recordedMoves, 1);
  assert.equal(out.values.breakevenCrossed, true);
  assert.equal(out.values.breakevenCrossAt, T0 + 3 * BAR_MS);
  const report = reportOf(measureStopPath(series, 0, { side: "long", stop: 99, threatPoints: 2, moves }, SPEC));
  assert.equal(report.epochs[1].bars, 0);
  assert.equal(report.epochs[1].minDistancePoints, null);
  assert.ok(out.notes?.some((n) => n.includes("no bars followed it inside the trade")));
  assert.ok(out.notes?.some((n) => n.includes("The last recorded move sits at the exit")));
});

test("threat episodes count runs, not bars: threatened, threatened, calm, threatened is two episodes", () => {
  const series = seriesOf([
    ENTRY_BAR,
    [100, 100.25, 99.5, 100], // 0.5 from the stop: threatened
    [100, 100.25, 99.75, 100], // 0.75: threatened
    [101.5, 101.75, 101.25, 101.5], // 2.25 from the stop: calm
    [101.5, 101.5, 99.25, 100], // 0.25: threatened again
  ]);
  const report = reportOf(measureStopPath(series, 0, { side: "long", stop: 99, threatPoints: 2, moves: [] }, SPEC));
  assert.equal(report.threatenedMinutes, 3);
  assert.equal(report.threatEpisodes, 2);
  assert.equal(report.epochs[0].longestThreatBars, 2);
});

test("a bar through the stop reports a negative closest approach and names the touch", () => {
  const series = seriesOf([
    ENTRY_BAR,
    [100, 100.25, 98.75, 99.25], // low 98.75 trades through the 99 stop
  ]);
  const out = stopPath.compute(ctxFor(series, 0, { side: "long", stop: 99 }, []));
  if (!out.ok) assert.fail(out.detail);
  near(out.values.minDistancePoints as number, -0.25);
  assert.equal(out.values.stopTouched, true);
  assert.ok(out.notes?.some((n) => n.includes("the stop was touched")));
});

test("no bars after the entry bar is a coverage failure, never a dressed-up zero", () => {
  const series = seriesOf([ENTRY_BAR]);
  const out = stopPath.compute(ctxFor(series, 0, { side: "long", stop: 99 }, []));
  assert.equal(out.ok, false);
  if (!out.ok) assert.equal(out.reason, "coverage");
});

test("missing bars inside the window are counted and named; figures cover the bars present only", () => {
  const series = seriesAt([
    [0, ENTRY_BAR],
    [1, [100, 100.5, 99.5, 100.25]],
    [4, [100.25, 100.75, 100, 100.5]], // minutes 2 and 3 are missing
  ]);
  const out = stopPath.compute(ctxFor(series, 0, { side: "long", stop: 99 }, []));
  if (!out.ok) assert.fail(out.detail);
  assert.equal(out.values.barsUsed, 2);
  assert.equal(out.values.barsExpected, 4);
  assert.equal(out.values.measuredThrough, T0 + 5 * BAR_MS);
  assert.ok(out.notes?.some((n) => n.includes("2 bars are missing inside the measured window")));
});

test("a move recorded at the entry bar's close is the stop in force from the start", () => {
  const series = seriesOf([
    ENTRY_BAR,
    [100, 100.5, 99.75, 100.25], // low 99.75: 0.25 from the moved stop 99.5, 0.75 from the initial 99
  ]);
  const moves: LabStopMove[] = [{ atMs: T0 + BAR_MS, price: 99.5 }];
  const report = reportOf(measureStopPath(series, 0, { side: "long", stop: 99, threatPoints: 2, moves }, SPEC));
  assert.equal(report.epochs.length, 1);
  assert.equal(report.epochs[0].source, "recorded");
  assert.equal(report.epochs[0].moveNumber, 1);
  assert.equal(report.epochs[0].stop, 99.5);
  near(report.minDistancePoints, 0.25);
});

test("without a trade's recorded moves in context, the skill refuses and says what it needs", () => {
  const series = seriesOf([ENTRY_BAR, [100, 100.5, 99.5, 100.25]]);
  const pre = stopPath.preflight(ctxFor(series, 0, { side: "long", stop: 99 }));
  assert.equal(pre.ok, false);
  if (!pre.ok) assert.match(pre.detail, /send trade_id/);
});

test("recorded entry anchors the path: a news bar that closed past the stop does not refuse the trade", () => {
  // The trade-20261123-a shape: the bar before the entry minute closed at 100, far below the
  // recorded stop; the recorded fill (110) sits inside the next bar, whose range crosses the stop.
  // Reconstruction anchors on the record: the containing bar is the entry bar and is not measured.
  const series = seriesOf([
    [100.25, 100.5, 99.75, 100], // trigger bar (last closed by the entry time)
    [100, 116, 99.5, 114], // the news bar containing the recorded fill at 110; its low crossed the stop pre-fill
    [114, 118, 113, 116], // first measured bar: low 113 is 8 points above the 105 stop
    [116, 120, 115.5, 119],
  ]);
  const ctx = ctxFor(series, 0, { side: "long", stop: 105 }, [], { entryMs: T0 + BAR_MS, entryPrice: 110 });
  const out = stopPath.compute(ctx);
  if (!out.ok) assert.fail(out.detail);
  assert.equal(out.values.entryPrice, 110);
  assert.equal(out.values.barsUsed, 2, "the entry bar itself is never measured");
  near(out.values.minDistancePoints as number, 8, "the pre-fill dip inside the entry bar is not counted against the stop");
  assert.equal(out.values.stopTouched, false);
  near(out.values.mfePoints as number, 10);
  near(out.values.maePoints as number, 0, "price never went adverse after the entry bar");
});

test("execute: stopPath runs on a closed trade with its recorded moves, and only there", () => {
  const rows: SourceBar[] = [
    [100, 100.25, 99.75, 100],
    [100, 100.5, 99.5, 100.25],
    [100.25, 100.75, 100, 100.5],
    [100.5, 100.75, 100, 100.5],
    [100.5, 101, 100.25, 100.75],
  ].map(([open, high, low, close], n) => ({ time: T0 + n * BAR_MS, open, high, low, close, volume: 1000 }));
  const trade: TradeEvidence = {
    entryMs: T0 + BAR_MS, exitMs: T0 + 5 * BAR_MS, side: "long", stop: 99, target: null, entryPrice: 100,
    stopMoves: [{ atMs: T0 + 3 * BAR_MS, price: 99.75 }],
  };
  const outcome = executeSkills({ skillRefs: ["stopPath@1"], bars: rows, at: new Date(T0 + BAR_MS).toISOString(), trade, rSizeUsd: 300 });
  assert.ok(outcome.ok, outcome.ok ? "" : outcome.errors.map((e) => e.message).join("; "));
  const [run] = outcome.results;
  assert.equal(run.status, "ok");
  assert.equal(run.values?.epochs, 2);
  assert.equal(run.values?.recordedMoves, 1);
  assert.equal(run.values?.entryPrice, 100, "the recorded entry price anchors the measurement");
  assert.equal(run.values?.barsUsed, 3, "bars after the entry bar (which contains the entry time) only");
  assert.equal(run.params.stop, 99, "the stop defaults from the trade");
  assert.ok(run.notes?.some((n) => n.includes("recorded move #1")));

  const noTrade = executeSkills({ skillRefs: ["stopPath@1"], bars: rows, at: new Date(T0 + BAR_MS).toISOString() });
  assert.equal(noTrade.ok, false);
  if (!noTrade.ok) assert.match(noTrade.errors.map((e) => e.message).join("; "), /after-entry measure/);

  const noStop = executeSkills({
    skillRefs: ["stopPath@1"], bars: rows, at: new Date(T0 + 2 * BAR_MS).toISOString(),
    trade: { ...trade, stop: null }, rSizeUsd: 300,
  });
  assert.ok(noStop.ok);
  assert.equal(noStop.results[0].status, "unavailable");
  assert.match(noStop.results[0].unavailable?.detail ?? "", /Missing stop price: stopPath/);
});

test("a gap in the bars breaks a threat run: threatened bars on the two sides are separate episodes", () => {
  const series = seriesAt([
    [0, ENTRY_BAR],
    [1, [100, 100.25, 99.5, 100]], // 0.5 from the stop: threatened
    // minutes 2 and 3 are missing — what price did in them is unobserved
    [4, [100, 100.25, 99.5, 100]], // threatened again
  ]);
  const report = reportOf(measureStopPath(series, 0, { side: "long", stop: 99, threatPoints: 2, moves: [] }, SPEC));
  assert.equal(report.threatenedMinutes, 2);
  assert.equal(report.threatEpisodes, 2, "the gap cannot join the two threatened bars into one episode");
  assert.equal(report.epochs[0].longestThreatBars, 1);
  assert.equal(report.barsUsed, 2);
  assert.equal(report.barsExpected, 4);
});

test("a run before a gap keeps its length; the first bar after the gap starts a new episode", () => {
  const series = seriesAt([
    [0, ENTRY_BAR],
    [1, [100, 100.25, 99.5, 100]], // threatened
    [2, [100, 100.25, 99.75, 100]], // threatened
    // minute 3 is missing
    [4, [100, 100.25, 99.5, 100]], // threatened
    [5, [101.5, 101.75, 101.25, 101.5]], // calm
  ]);
  const report = reportOf(measureStopPath(series, 0, { side: "long", stop: 99, threatPoints: 2, moves: [] }, SPEC));
  assert.equal(report.threatenedMinutes, 3);
  assert.equal(report.threatEpisodes, 2);
  assert.equal(report.epochs[0].longestThreatBars, 2);
  assert.equal(report.barsExpected, 5);
});

test("bars that end before the trade's exit: the shortfall is counted and named, never absorbed", () => {
  const series = seriesOf([
    ENTRY_BAR,
    [100, 100.5, 99.5, 100.25],
    [100.25, 101, 100, 100.75],
    [100.75, 101.25, 100.5, 101],
    [101, 101.5, 100.75, 101.25],
  ]); // data reaches T0 + 5 minutes; the exit is at T0 + 10
  const request: StopPathRequest = {
    side: "long", stop: 99, threatPoints: 2, moves: [], expectedEndMs: T0 + 10 * BAR_MS,
  };
  const report = reportOf(measureStopPath(series, 0, request, SPEC));
  assert.equal(report.measuredThrough, T0 + 5 * BAR_MS);
  assert.equal(report.barsMissingAtEnd, 5);
  assert.equal(report.expectedEndMs, T0 + 10 * BAR_MS);
  assert.equal(report.barsExpected, report.barsUsed, "the tail is reported separately, not folded into the interior count");

  const ctx = ctxFor(series, 0, { side: "long", stop: 99 }, []);
  ctx.exitMs = T0 + 10 * BAR_MS;
  const out = stopPath.compute(ctx);
  if (!out.ok) assert.fail(out.detail);
  assert.equal(out.values.barsMissingAtEnd, 5);
  assert.ok(
    out.notes?.some((n) => n.includes("5 bars before the trade's exit") && n.includes("whether the stop was touched")),
    "the unmeasured tail is named in words, with the stop-touch caveat",
  );
});

test("data that reaches the exit reports no tail shortfall; no expected end, no inference", () => {
  const series = seriesOf([
    ENTRY_BAR,
    [100, 100.5, 99.5, 100.25],
    [100.25, 101, 100, 100.75],
  ]); // measured through T0 + 3 minutes
  const reached = reportOf(measureStopPath(series, 0, {
    side: "long", stop: 99, threatPoints: 2, moves: [], expectedEndMs: T0 + 3 * BAR_MS,
  }, SPEC));
  assert.equal(reached.barsMissingAtEnd, 0);
  const unasked = reportOf(measureStopPath(series, 0, { side: "long", stop: 99, threatPoints: 2, moves: [] }, SPEC));
  assert.equal(unasked.barsMissingAtEnd, 0);
  assert.equal(unasked.expectedEndMs, null);

  const out = stopPath.compute(ctxFor(series, 0, { side: "long", stop: 99 }, []));
  if (!out.ok) assert.fail(out.detail);
  assert.ok(!out.notes?.some((n) => n.includes("tail of the trade")), "no tail note when nothing is missing");
});

test("execute: a trade whose bars end before its exit reports the unmeasured tail by name", () => {
  const rows: SourceBar[] = [
    [100, 100.25, 99.75, 100],
    [100, 100.5, 99.5, 100.25],
    [100.25, 100.75, 100, 100.5],
    [100.5, 100.75, 100, 100.5],
    [100.5, 101, 100.25, 100.75],
  ].map(([open, high, low, close], n) => ({ time: T0 + n * BAR_MS, open, high, low, close, volume: 1000 }));
  const trade: TradeEvidence = {
    entryMs: T0 + BAR_MS, exitMs: T0 + 10 * BAR_MS, side: "long", stop: 99, target: null,
    entryPrice: 100, stopMoves: [],
  };
  const outcome = executeSkills({ skillRefs: ["stopPath@1"], bars: rows, at: new Date(T0 + BAR_MS).toISOString(), trade, rSizeUsd: 300 });
  assert.ok(outcome.ok, outcome.ok ? "" : outcome.errors.map((e) => e.message).join("; "));
  const [run] = outcome.results;
  assert.equal(run.status, "ok");
  assert.equal(run.values?.barsMissingAtEnd, 5, "the executor's exit reaches the skill: five bars of the trade are unmeasured");
  assert.ok(run.notes?.some((n) => n.includes("before the trade's exit")));
});
