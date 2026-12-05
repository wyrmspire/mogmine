// Stop path (kind "measure", knownAt "after-entry", docs/design-2026-11-24/09 §9 M4).
// Reconstructs a closed trade's stop path from the stops ON RECORD — the initial stop and the
// recorded stop moves — and measures what price did around each epoch's working stop: closest
// approach, threat episodes, the breakeven cross, and the excursion inside the epoch.
//
// Hard rule (the Wave 19 principle: never present an assumption as established evidence): this
// skill NEVER infers, invents or backfills an unrecorded stop move. Between recorded points the
// working stop is the last recorded stop by default, not by observation, and the report says so.
//
// Conventions follow measure.ts where they apply: prices are compared in integer ticks;
// MFE >= 0 and MAE <= 0, favourable-positive. Where stopPath differs from the simulation
// measures is deliberate: it RECONSTRUCTS the recorded trade, so — like excursions() in
// lib/trades.ts — it anchors on the trade's recorded entry price and treats the bar containing
// the recorded entry time as the entry bar, whose own range is never measured (the fill happened
// inside it; which part of its range preceded the fill is unknowable at 1-minute resolution).
// bracketOutcome, by contrast, simulates a hypothetical fill at the trigger close. A recorded
// move applies from the first measured bar that OPENS at or after its recorded time. A move
// recorded at or before the entry bar's close is the stop in force from the start.

import type {
  BarSeries, LabStopMove, ParamSpec, Skill, SkillContext, SkillMeta, SkillResult, SkipReason, Value,
} from "../types.ts";

const BAR_MS = 60_000;

export interface StopPathSpec { tickSize: number }

export interface StopPathRequest {
  side: "long" | "short";
  /** The trade's initial stop: evidence, refused by the wrapper when absent or non-positive. */
  stop: number;
  /** Distance from price to the working stop, in points, at or under which a bar is threatened. */
  threatPoints: number;
  /** Recorded stop moves from the trade record (any order; sorted here, never edited). */
  moves: readonly LabStopMove[];
  /** The trade's recorded entry time (UTC ms). The bar containing it is the entry bar. */
  entryMs?: number;
  /** The trade's recorded entry price. Absent, the trigger close anchors the measurement. */
  entryPrice?: number | null;
  /** The trade's recorded exit time (UTC ms): the close the measurement is expected to reach.
   * Used only to name a trailing shortfall when the supplied bars end early; it never extends
   * or truncates the measurement itself. Absent, no end is expected and none is inferred. */
  expectedEndMs?: number;
}

export interface StopPathEpoch {
  /** 1-based, in time order. */
  index: number;
  source: "initial" | "recorded";
  /** 1-based recorded-move number when source is "recorded", else null. */
  moveNumber: number | null;
  stop: number;
  /** Epoch start (UTC ms): the decision time for epoch 1, else the move's recorded time. */
  fromMs: number;
  bars: number;
  /** Closest price came to this epoch's stop (points; negative means the bar traded through it). */
  minDistancePoints: number | null;
  /** Close time (UTC ms) of the bar where the closest approach occurred. */
  minDistanceAt: number | null;
  threatenedBars: number;
  threatEpisodes: number;
  longestThreatBars: number;
  mfePoints: number | null;
  maePoints: number | null;
}

export interface StopPathReport {
  epochs: readonly StopPathEpoch[];
  recordedMoves: number;
  initialStop: number;
  finalStop: number;
  entryPrice: number;
  minDistancePoints: number;
  minDistanceAt: number;
  stopTouched: boolean;
  threatenedMinutes: number;
  threatEpisodes: number;
  breakevenCrossed: boolean;
  /** Recorded time (UTC ms) of the first move that put the stop at or past the entry, else null. */
  breakevenCrossAt: number | null;
  mfePoints: number;
  maePoints: number;
  barsUsed: number;
  /** Bars present plus bars missing inside the measured window (same-session gaps only). */
  barsExpected: number;
  /** Bars missing between the last bar measured and the expected end, when one was supplied:
   * the supplied bars ended that many bars before the trade's exit. Zero when the data reaches
   * the expected end, or when no expected end was supplied. */
  barsMissingAtEnd: number;
  /** The expected end supplied with the request (UTC ms), else null. */
  expectedEndMs: number | null;
  /** Close time (UTC ms) of the last bar measured. */
  measuredThrough: number;
}

type Failure = { ok: false; reason: SkipReason; detail: string };
export type StopPathResult = { ok: true; report: StopPathReport } | Failure;

const fail = (reason: SkipReason, detail: string): Failure => ({ ok: false, reason, detail });

/** Integer tick count for a price on the grid, or null when it is off the grid or not finite. */
function onGrid(price: number, tick: number): number | null {
  const ticks = price / tick;
  const rounded = Math.round(ticks);
  return Number.isFinite(ticks) && Math.abs(ticks - rounded) < 1e-6 ? rounded : null;
}

interface EpochState extends StopPathEpoch { stopTicks: number; run: number }

/** Reconstruct the stop path over the bars after the entry bar i. Pure: no I/O. */
export function measureStopPath(
  series: BarSeries, i: number, request: StopPathRequest, spec: StopPathSpec,
): StopPathResult {
  if (!Number.isInteger(i) || i < 0 || i >= series.time.length) return fail("warmup", "No decision bar.");
  const tick = spec.tickSize;
  if (!(tick > 0)) return fail("bad-params", "Tick size must be positive.");
  if (!(request.threatPoints >= 0)) return fail("bad-params", "Threat threshold must be zero or more points.");
  const sign = request.side === "long" ? 1 : -1;
  const entryTicks = Math.round((request.entryPrice ?? series.close[i]) / tick);
  const initialStopTicks = onGrid(request.stop, tick);
  if (initialStopTicks === null || sign * (entryTicks - initialStopTicks) <= 0) {
    return fail("bad-params", "Stop must sit behind the entry, on the tick grid.");
  }
  // The entry bar is the bar containing the recorded entry time (or the trigger bar when no
  // recorded time is supplied); measurement covers the bars after it, never the bar itself.
  const entryBarOpen = request.entryMs !== undefined
    ? Math.floor(request.entryMs / BAR_MS) * BAR_MS
    : series.time[i];
  const decisionMs = entryBarOpen + BAR_MS;

  // Epochs: the record, time-sorted. Moves at or before the decision time fold into the opening
  // epoch (the last of them is the stop in force from the start); later moves open their own
  // epoch at their recorded time, including a terminal epoch when a move lands at the exit.
  const sorted = [...request.moves].sort((a, b) => a.atMs - b.atMs);
  const epochs: EpochState[] = [];
  const pushEpoch = (source: "initial" | "recorded", moveNumber: number | null, stop: number, fromMs: number) => {
    epochs.push({
      index: epochs.length + 1, source, moveNumber, stop, fromMs, bars: 0,
      minDistancePoints: null, minDistanceAt: null, threatenedBars: 0, threatEpisodes: 0,
      longestThreatBars: 0, mfePoints: null, maePoints: null,
      stopTicks: Math.round(stop / tick), run: 0,
    });
  };
  let opening = 0;
  while (opening < sorted.length && sorted[opening].atMs <= decisionMs) opening += 1;
  // A folded epoch keeps the move's own recorded time: every bar after i opens at or after the
  // decision time, so the earlier boundary cannot misassign a bar, and the note stays truthful.
  if (opening > 0) pushEpoch("recorded", opening, sorted[opening - 1].price, sorted[opening - 1].atMs);
  else pushEpoch("initial", null, request.stop, decisionMs);
  for (let m = opening; m < sorted.length; m += 1) pushEpoch("recorded", m + 1, sorted[m].price, sorted[m].atMs);

  // The breakeven cross is a record event: the first recorded move whose stop sits at or past
  // the entry on the profit side. The initial stop cannot cross (it must sit behind the entry).
  let breakevenCrossAt: number | null = null;
  for (const move of sorted) {
    if (sign * (Math.round(move.price / tick) - entryTicks) >= 0) { breakevenCrossAt = move.atMs; break; }
  }

  let epochAt = 0;
  let barsUsed = 0;
  let missing = 0;
  const entryIndex = series.byTime.get(entryBarOpen);
  let prevOpen = entryBarOpen;
  let prevSession: string | null = entryIndex !== undefined ? series.sessionDate[entryIndex] : null;
  let lastOpen = entryBarOpen;
  let minDistancePoints = Number.POSITIVE_INFINITY;
  let minDistanceAt = 0;
  let mfeTicks = 0;
  let maeTicks = 0;
  for (let k = i + 1; k < series.time.length; k += 1) {
    if (series.time[k] <= entryBarOpen) continue; // the entry bar itself is never measured
    while (epochAt + 1 < epochs.length && epochs[epochAt + 1].fromMs <= series.time[k]) epochAt += 1;
    const epoch = epochs[epochAt];
    if (prevSession !== null && series.time[k] - prevOpen > BAR_MS) {
      // A gap in the bars: what price did inside it is unobserved, so a threat run cannot be
      // carried across it — the threatened bars on the two sides are separate episodes, never
      // one joined run. The missing count stays same-session only (a session break is a
      // scheduled close, not lost data), but the run break applies to any unobserved interval.
      if (series.sessionDate[k] === prevSession) missing += (series.time[k] - prevOpen) / BAR_MS - 1;
      epoch.run = 0;
    }
    prevOpen = series.time[k];
    prevSession = series.sessionDate[k];
    lastOpen = series.time[k];
    barsUsed += 1;
    epoch.bars += 1;
    const adverse = Math.round((sign > 0 ? series.low[k] : series.high[k]) / tick);
    const favourable = Math.round((sign > 0 ? series.high[k] : series.low[k]) / tick);
    const distancePoints = sign * (adverse - epoch.stopTicks) * tick;
    if (epoch.minDistancePoints === null || distancePoints < epoch.minDistancePoints) {
      epoch.minDistancePoints = distancePoints;
      epoch.minDistanceAt = series.time[k] + BAR_MS;
    }
    if (distancePoints < minDistancePoints) {
      minDistancePoints = distancePoints;
      minDistanceAt = series.time[k] + BAR_MS;
    }
    const mfe = sign * (favourable - entryTicks);
    const mae = sign * (adverse - entryTicks);
    epoch.mfePoints = Math.max(epoch.mfePoints ?? 0, mfe * tick);
    epoch.maePoints = Math.min(epoch.maePoints ?? 0, mae * tick);
    mfeTicks = Math.max(mfeTicks, mfe);
    maeTicks = Math.min(maeTicks, mae);
    if (distancePoints <= request.threatPoints) {
      epoch.threatenedBars += 1;
      epoch.run += 1;
      if (epoch.run === 1) epoch.threatEpisodes += 1;
      epoch.longestThreatBars = Math.max(epoch.longestThreatBars, epoch.run);
    } else epoch.run = 0;
  }
  if (barsUsed === 0) return fail("coverage", "No bars after the entry bar in the data supplied: the stop path cannot be measured.");

  const measuredThrough = lastOpen + BAR_MS;
  let barsMissingAtEnd = 0;
  if (request.expectedEndMs !== undefined && Number.isFinite(request.expectedEndMs)) {
    // The last bar that could have closed by the expected end closes on the minute boundary
    // at or before it; every whole bar slot after the last measured bar is unmeasured tail.
    const expectedThrough = Math.floor(request.expectedEndMs / BAR_MS) * BAR_MS;
    if (expectedThrough > measuredThrough) {
      barsMissingAtEnd = Math.round((expectedThrough - measuredThrough) / BAR_MS);
    }
  }

  const last = epochs[epochs.length - 1];
  return {
    ok: true,
    report: {
      epochs: epochs.map((epoch) => ({
        index: epoch.index, source: epoch.source, moveNumber: epoch.moveNumber, stop: epoch.stop,
        fromMs: epoch.fromMs, bars: epoch.bars, minDistancePoints: epoch.minDistancePoints,
        minDistanceAt: epoch.minDistanceAt, threatenedBars: epoch.threatenedBars,
        threatEpisodes: epoch.threatEpisodes, longestThreatBars: epoch.longestThreatBars,
        mfePoints: epoch.mfePoints, maePoints: epoch.maePoints,
      })),
      recordedMoves: sorted.length,
      initialStop: request.stop,
      finalStop: last.stop,
      entryPrice: entryTicks * tick,
      minDistancePoints,
      minDistanceAt,
      stopTouched: minDistancePoints <= 0,
      threatenedMinutes: epochs.reduce((sum, e) => sum + e.threatenedBars, 0),
      threatEpisodes: epochs.reduce((sum, e) => sum + e.threatEpisodes, 0),
      breakevenCrossed: breakevenCrossAt !== null,
      breakevenCrossAt,
      mfePoints: mfeTicks * tick,
      maePoints: maeTicks * tick,
      barsUsed,
      barsExpected: barsUsed + missing,
      barsMissingAtEnd,
      expectedEndMs: request.expectedEndMs !== undefined && Number.isFinite(request.expectedEndMs)
        ? request.expectedEndMs
        : null,
      measuredThrough,
    },
  };
}

// ---- Skill wrapper --------------------------------------------------------------------------------------------

function withDefaults(specs: readonly ParamSpec[], params: Record<string, Value>): Record<string, Value> {
  const merged: Record<string, Value> = {};
  for (const spec of specs) merged[spec.key] = params[spec.key] ?? spec.default;
  return merged;
}

function numberParam(params: Record<string, Value>, key: string): number | null {
  const value = params[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function sideParam(params: Record<string, Value>): "long" | "short" | null {
  const value = params.side;
  return value === "long" || value === "short" ? value : null;
}

/**
 * The stop is evidence, not a recipe knob (Wave 19, as in measure.ts): it is read from the
 * caller's raw params and refused when absent or non-positive, never filled from the declared
 * default. On a trade run the executor fills it from the trade's initial (else working) stop.
 */
function stopFrom(params: Record<string, Value>): { ok: true; stop: number } | Failure {
  const stop = numberParam(params, "stop");
  if (stop === null || !(stop > 0)) {
    return fail("bad-params", "Missing stop price: stopPath requires a positive stop price.");
  }
  return { ok: true, stop };
}

const STOP_PATH_PARAMS: readonly ParamSpec[] = [
  { key: "side", type: "enum", default: "long", options: ["long", "short"], label: "Side" },
  { key: "stop", type: "number", default: 0, label: "Stop price (from the recipe)" },
  { key: "threatPoints", type: "number", default: 2, min: 0, label: "Threat threshold (points from the working stop)" },
];

const stopPathMeta: SkillMeta = {
  id: "stopPath",
  version: "1.1.0",
  kind: "measure",
  title: "Stop path (M4)",
  description:
    "Reconstructs the trade's stop path from the stops on record — the initial stop and each recorded stop move — " +
    "and measures, per epoch, how close price came to the working stop, threat episodes, the breakeven cross and the " +
    "excursion. Unrecorded moves are never inferred: where the record is silent, the report says so.",
  status: "active",
  params: STOP_PATH_PARAMS,
  outputs: [
    { key: "epochs", type: "number", label: "Epochs in the stop path" },
    { key: "recordedMoves", type: "number", label: "Stop moves on record" },
    { key: "initialStop", type: "number", label: "Initial stop price" },
    { key: "finalStop", type: "number", label: "Final working stop price" },
    { key: "entryPrice", type: "number", label: "Entry price (trade record; trigger close when unrecorded)" },
    { key: "minDistancePoints", type: "number", label: "Closest approach to the working stop (points)", unit: "points" },
    { key: "minDistanceAt", type: "number", label: "Closest approach bar close (UTC ms)" },
    { key: "stopTouched", type: "boolean", label: "Price reached the working stop" },
    { key: "threatenedMinutes", type: "number", label: "Minutes within the threat threshold", unit: "minutes" },
    { key: "threatEpisodes", type: "number", label: "Threat episodes" },
    { key: "threatThresholdPoints", type: "number", label: "Threat threshold used (points)", unit: "points" },
    { key: "breakevenCrossed", type: "boolean", label: "A recorded move put the stop at or past the entry" },
    { key: "breakevenCrossAt", type: "number", label: "Breakeven cross (recorded time, UTC ms)" },
    { key: "mfePoints", type: "number", label: "MFE (points)", unit: "points" },
    { key: "maePoints", type: "number", label: "MAE (points)", unit: "points" },
    { key: "barsUsed", type: "number", label: "Bars measured" },
    { key: "barsExpected", type: "number", label: "Bars expected in the measured window" },
    { key: "barsMissingAtEnd", type: "number", label: "Bars missing at the end of the window (before the exit)" },
    { key: "measuredThrough", type: "number", label: "Measured through (UTC ms)" },
  ],
  needs: { baseTimeframe: "1m", lookbackMinutes: 0, volume: false },
  knownAt: "after-entry",
  warnings: ["After-entry measure: reads bars after the trigger only. Never use it in a trigger."],
};

const fmt = (value: number): string => value.toFixed(2);
const iso = (ms: number): string => new Date(ms).toISOString();
const signed = (value: number): string => (value > 0 ? `+${fmt(value)}` : fmt(value));

function epochNote(epoch: StopPathEpoch, threatPoints: number): string {
  const head = epoch.source === "initial"
    ? `Epoch ${epoch.index}: initial stop ${fmt(epoch.stop)}`
    : `Epoch ${epoch.index}: recorded move #${epoch.moveNumber} at ${iso(epoch.fromMs)} set the stop to ${fmt(epoch.stop)}`;
  if (epoch.bars === 0 || epoch.minDistancePoints === null || epoch.minDistanceAt === null
    || epoch.mfePoints === null || epoch.maePoints === null) {
    return `${head} — no bars followed it inside the trade, so nothing is measured against this stop.`;
  }
  const threat = epoch.threatenedBars === 0
    ? `never within the ${fmt(threatPoints)}-pt threat threshold`
    : `threatened for ${epoch.threatenedBars} bar${epoch.threatenedBars === 1 ? "" : "s"} in `
      + `${epoch.threatEpisodes} episode${epoch.threatEpisodes === 1 ? "" : "s"} (longest ${epoch.longestThreatBars})`
      + (epoch.minDistancePoints <= 0 ? "; the stop was touched" : "");
  return `${head}, in force for ${epoch.bars} bar${epoch.bars === 1 ? "" : "s"}: closest approach `
    + `${fmt(epoch.minDistancePoints)} pts at ${iso(epoch.minDistanceAt)}; MFE ${signed(epoch.mfePoints)} pts / `
    + `MAE ${signed(epoch.maePoints)} pts; ${threat}.`;
}

function reportNotes(report: StopPathReport, threatPoints: number): string[] {
  const notes = report.epochs.map((epoch) => epochNote(epoch, threatPoints));
  if (report.recordedMoves === 0) {
    notes.push(
      "No stop moves are recorded for this trade: everything above is measured against the initial stop, "
      + "the only stop on record. Any move made but not recorded is invisible to this skill.",
    );
  } else {
    notes.push(
      `${report.recordedMoves} stop move${report.recordedMoves === 1 ? "" : "s"} recorded. Between recorded points `
      + "the working stop is the last recorded stop; unrecorded moves, if any were made, are invisible to this skill.",
    );
    const lastMove = report.epochs[report.epochs.length - 1];
    if (lastMove.source === "recorded" && lastMove.bars === 0 && lastMove.fromMs >= report.measuredThrough) {
      notes.push(
        "The last recorded move sits at the exit; the path before it ran on the earlier stop by default, "
        + "not by observation.",
      );
    }
  }
  const missing = report.barsExpected - report.barsUsed;
  if (missing > 0) {
    notes.push(
      `${missing} bar${missing === 1 ? " is" : "s are"} missing inside the measured window; every figure is `
      + `measured over the ${report.barsUsed} bars present.`,
    );
  }
  if (report.barsMissingAtEnd > 0 && report.expectedEndMs !== null) {
    notes.push(
      `The bars supplied end at ${iso(report.measuredThrough)}, ${report.barsMissingAtEnd} `
      + `bar${report.barsMissingAtEnd === 1 ? "" : "s"} before the trade's exit at ${iso(report.expectedEndMs)}: `
      + "the tail of the trade is unmeasured, and every figure above — including whether the stop "
      + "was touched — covers the bars present only.",
    );
  }
  return notes;
}

function parseRequest(ctx: SkillContext): { ok: true; request: StopPathRequest } | Failure {
  const stopParsed = stopFrom(ctx.params);
  if (!stopParsed.ok) return stopParsed;
  if (ctx.stopMoves === undefined) {
    return fail("bad-params", "stopPath runs on a closed trade: it needs the trade's recorded stop moves (send trade_id).");
  }
  const p = withDefaults(STOP_PATH_PARAMS, ctx.params);
  const side = sideParam(p);
  const threatPoints = numberParam(p, "threatPoints");
  if (side === null || threatPoints === null || threatPoints < 0) {
    return fail("bad-params", "Stop path parameters are missing or invalid.");
  }
  return {
    ok: true,
    request: {
      side, stop: stopParsed.stop, threatPoints, moves: ctx.stopMoves,
      entryMs: ctx.entryMs, entryPrice: ctx.entryPrice, expectedEndMs: ctx.exitMs,
    },
  };
}

export const stopPath: Skill = {
  meta: stopPathMeta,
  preflight: (ctx) => {
    const parsed = parseRequest(ctx);
    return parsed.ok ? { ok: true } : parsed;
  },
  compute: (ctx: SkillContext): SkillResult => {
    const parsed = parseRequest(ctx);
    if (!parsed.ok) return parsed;
    const result = measureStopPath(ctx.series, ctx.i, parsed.request, ctx.spec);
    if (!result.ok) return result;
    const { report } = result;
    return {
      ok: true,
      values: {
        epochs: report.epochs.length,
        recordedMoves: report.recordedMoves,
        initialStop: report.initialStop,
        finalStop: report.finalStop,
        entryPrice: report.entryPrice,
        minDistancePoints: report.minDistancePoints,
        minDistanceAt: report.minDistanceAt,
        stopTouched: report.stopTouched,
        threatenedMinutes: report.threatenedMinutes,
        threatEpisodes: report.threatEpisodes,
        threatThresholdPoints: parsed.request.threatPoints,
        breakevenCrossed: report.breakevenCrossed,
        breakevenCrossAt: report.breakevenCrossAt,
        mfePoints: report.mfePoints,
        maePoints: report.maePoints,
        barsUsed: report.barsUsed,
        barsExpected: report.barsExpected,
        barsMissingAtEnd: report.barsMissingAtEnd,
        measuredThrough: report.measuredThrough,
      },
      notes: reportNotes(report, parsed.request.threatPoints),
    };
  },
};

/** The stop-path measure for the registry. Measures are never triggers. */
export const STOP_PATH_SKILLS: readonly Skill[] = [stopPath];
