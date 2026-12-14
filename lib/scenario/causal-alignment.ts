// docs/42 gap 3: multi-timeframe causal alignment for a scenario card.
// One decision_at, stated per timeframe: a timeframe is either closed at the
// decision (decision on its bar boundary; the bar ending there is knowable)
// or forming (decision inside its bar; only the elapsed part is knowable).
// The archived HTF bar containing the decision is a completed bar — its
// high/low/close include minutes after the decision, so drawing it hollow
// would still leak the future. The honest forming bar is synthesized from
// the closed 1m bars inside it, and when those minutes are not all present
// the answer is can't-tell, never a guess (docs/39 invariant 3).
import { expectedInsideBarTimes, TIMEFRAME_MINUTES } from "../trades.ts";
import type { Candle } from "../trades.ts";
import type { ChartTimeframe } from "../chart-svg/document.ts";

export interface TimeframeAlignment {
  timeframe: ChartTimeframe;
  state: "closed" | "forming";
  /** Open time of the bar containing the decision (the next bar when closed). */
  barStart: string;
  barEnd: string;
  /** Minutes of the containing bar elapsed at the decision; 0 when closed. */
  elapsedMinutes: number;
  /** Last instant whose bar data is fully knowable at the decision. */
  knownThrough: string;
  /** Chart-document fields for this timeframe's card. */
  chartFields: { decision_at: string; forming_bar_elapsed_minutes?: number };
}

const iso = (ms: number) => new Date(ms).toISOString();

export function alignTimeframe(decisionMs: number, timeframe: ChartTimeframe): TimeframeAlignment {
  const barMs = TIMEFRAME_MINUTES[timeframe] * 60_000;
  const barStart = Math.floor(decisionMs / barMs) * barMs;
  const elapsedMs = decisionMs - barStart;
  const forming = elapsedMs > 0;
  return {
    timeframe,
    state: forming ? "forming" : "closed",
    barStart: iso(barStart),
    barEnd: iso(barStart + barMs),
    elapsedMinutes: elapsedMs / 60_000,
    knownThrough: iso(forming ? barStart : decisionMs),
    chartFields: {
      decision_at: iso(decisionMs),
      ...(forming ? { forming_bar_elapsed_minutes: elapsedMs / 60_000 } : {}),
    },
  };
}

/** The route's assembly table: one decision, every timeframe's honest state. */
export function alignDecision(decisionAt: string, timeframes: readonly ChartTimeframe[]): TimeframeAlignment[] {
  const decisionMs = Date.parse(decisionAt);
  if (!Number.isFinite(decisionMs)) throw new Error(`decision_at must be an ISO-8601 time, got "${decisionAt}".`);
  return timeframes.map((tf) => alignTimeframe(decisionMs, tf));
}

export interface DecisionCut {
  /** Bars fully closed by the decision, in input order. */
  bars: Candle[];
  /** The archived bar containing the decision, dropped: its OHLC is future-tainted. */
  droppedContaining: boolean;
  /** Bars opening at or after the decision, dropped. */
  droppedFuture: number;
}

/** A bar is knowable only once it has closed by the decision (the Practice-seal rule). */
export function cutBarsAtDecision(bars: readonly Candle[], timeframe: ChartTimeframe, decisionMs: number): DecisionCut {
  const barMs = TIMEFRAME_MINUTES[timeframe] * 60_000;
  const kept: Candle[] = [];
  let droppedContaining = false;
  let droppedFuture = 0;
  for (const bar of bars) {
    if (bar.time + barMs <= decisionMs) kept.push(bar);
    else if (bar.time < decisionMs) droppedContaining = true;
    else droppedFuture += 1;
  }
  return { bars: kept, droppedContaining, droppedFuture };
}

export type PartialBar =
  | { ok: true; bar: Candle; minutesUsed: number }
  | { ok: false; reason: string };

/**
 * The forming bar as it stood at the decision, built only from closed 1m
 * bars inside [barStart, decision). Every expected trading minute must be
 * present; a gap is can't-tell. A decision with seconds uses the closed
 * minutes only — the partial minute is not knowable as a bar yet.
 */
export function partialBarFromMinutes(
  minuteBars: readonly Candle[],
  timeframe: ChartTimeframe,
  decisionMs: number,
  symbol?: string,
): PartialBar {
  const align = alignTimeframe(decisionMs, timeframe);
  if (align.state === "closed") return { ok: false, reason: `the decision is on a ${timeframe} bar boundary; there is no forming bar` };
  const barStart = Date.parse(align.barStart);
  const expected = expectedInsideBarTimes(barStart, decisionMs, 60_000, symbol);
  if (expected.length === 0) {
    return { ok: false, reason: `no closed 1m bar inside the forming ${timeframe} bar yet; the partial bar can't be told` };
  }
  const byTime = new Map(minuteBars.map((b) => [b.time, b]));
  const used: Candle[] = [];
  for (const t of expected) {
    const bar = byTime.get(t);
    if (!bar) return { ok: false, reason: `the 1m bar at ${iso(t)} is missing; the forming ${timeframe} bar can't be told` };
    used.push(bar);
  }
  return {
    ok: true,
    minutesUsed: used.length,
    bar: {
      time: barStart,
      open: used[0].open,
      high: Math.max(...used.map((b) => b.high)),
      low: Math.min(...used.map((b) => b.low)),
      close: used[used.length - 1].close,
      volume: used.reduce((sum, b) => sum + b.volume, 0),
    },
  };
}
