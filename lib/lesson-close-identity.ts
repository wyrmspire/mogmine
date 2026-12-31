// Close identity across timeframe switches (Nerd Out 4, finding 4-4):
// "Switching from a one-minute to a five-minute close can change the answer.
// Keep the original close identified on the new view or say that this view
// cannot show it. If the user asks to evaluate the five-minute close instead,
// record a different comparison."
// Pure. The lesson's tested close is the close of the last 5m bar before the
// decision (10:05 CT). A view on another timeframe shows that close only when
// one of its bars, completed by the decision, ends at the same instant with
// the same price. Otherwise the view says it cannot show it and still names
// the original. Judging the view's own latest completed close is recorded as
// a separate comparison; the original is never replaced.
import { aggregateCandlesWithMeta } from "./candle-aggregation.ts";
import { TIMEFRAME_MINUTES } from "./trades.ts";
import type { Candle, Timeframe } from "./trades.ts";
import { lessonCandles, type LessonSide } from "./teaching-lesson.ts";
import { LESSON_DECISION_MS, lessonBars } from "./teaching-chart.ts";

const MINUTE_MS = 60_000;
/** The lesson specimen is drawn from 5m bars. */
export const LESSON_TESTED_TIMEFRAME: Timeframe = "5m";
/** Views the lesson offers. The shared chart document draws 1m, 5m and 15m. */
export const LESSON_VIEW_TIMEFRAMES: readonly Timeframe[] = ["1m", "5m", "15m"];

export interface CloseIdentity {
  timeframe: Timeframe;
  /** Instant the bar closed, UTC ms. */
  closedAtMs: number;
  price: number;
}

const ctClock = (ms: number) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "America/Chicago", hour: "2-digit", minute: "2-digit", hour12: false }).format(ms);
const price = (n: number) => n.toFixed(2);

export function describeClose(close: CloseIdentity): string {
  return `${close.timeframe} close ${price(close.price)} at ${ctClock(close.closedAtMs)} CT`;
}

/** The close the lesson's question is about: the last visible 5m bar, which closes at the decision. */
export function lessonTestedClose(side: LessonSide): CloseIdentity {
  const candles = lessonCandles(side);
  return { timeframe: LESSON_TESTED_TIMEFRAME, closedAtMs: LESSON_DECISION_MS, price: candles[candles.length - 1][3] };
}

export interface ViewBar {
  openMs: number;
  closeMs: number;
  close: number;
  complete: boolean;
}

/** Bars of the lesson on a view timeframe, from bars that had closed by the
 *  decision only (nothing after it, revealed or not). A view finer than the
 *  5m specimen cannot be built, so it has no bars. */
export function lessonViewBars(side: LessonSide, view: Timeframe): ViewBar[] {
  const viewMin = TIMEFRAME_MINUTES[view];
  const sourceMin = TIMEFRAME_MINUTES[LESSON_TESTED_TIMEFRAME];
  if (viewMin < sourceMin) return [];
  const known: Candle[] = lessonBars(side, false).filter((b) => b.time + sourceMin * MINUTE_MS <= LESSON_DECISION_MS);
  if (view === LESSON_TESTED_TIMEFRAME) {
    return known.map((b) => ({ openMs: b.time, closeMs: b.time + sourceMin * MINUTE_MS, close: b.close, complete: true }));
  }
  return aggregateCandlesWithMeta(known, view, { sourceMinutes: sourceMin }).map((m) => ({
    openMs: m.candle.time,
    closeMs: m.candle.time + viewMin * MINUTE_MS,
    close: m.candle.close,
    // A bucket counts only when every source bar is there and the bucket has ended by the decision.
    complete: m.complete && m.candle.time + viewMin * MINUTE_MS <= LESSON_DECISION_MS,
  }));
}

export interface CloseViewRead {
  original: CloseIdentity;
  view: Timeframe;
  /** The original close as this view shows it, or null when it cannot. */
  shown: CloseIdentity | null;
  note: string;
}

/** How a view on `view` treats the lesson's tested close. */
export function lessonCloseOnView(side: LessonSide, view: Timeframe): CloseViewRead {
  const original = lessonTestedClose(side);
  const bars = lessonViewBars(side, view);
  const match = bars.find((b) => b.complete && b.closeMs === original.closedAtMs && Math.abs(b.close - original.price) < 1e-9);
  if (match) {
    const shown = { timeframe: view, closedAtMs: match.closeMs, price: match.close };
    const note = view === original.timeframe
      ? `Tested close: ${describeClose(original)}.`
      : `Tested close: ${describeClose(original)}. This ${view} view shows the same close (${describeClose(shown)}).`;
    return { original, view, shown, note };
  }
  let why: string;
  if (TIMEFRAME_MINUTES[view] < TIMEFRAME_MINUTES[original.timeframe]) {
    why = `the lesson has only ${original.timeframe} bars, so a ${view} close cannot be read from it`;
  } else {
    const holding = bars.find((b) => b.openMs < original.closedAtMs && original.closedAtMs < b.closeMs)
      ?? bars.find((b) => b.openMs < original.closedAtMs && b.closeMs >= original.closedAtMs && !b.complete);
    why = holding
      ? `the ${view} bar from ${ctClock(holding.openMs)} CT closes at ${ctClock(holding.closeMs)} CT${holding.complete ? "" : ", after the decision"}, not at ${ctClock(original.closedAtMs)} CT`
      : `no completed ${view} bar ends at ${ctClock(original.closedAtMs)} CT`;
  }
  return { original, view, shown: null, note: `Tested close: ${describeClose(original)}. This ${view} view cannot show it: ${why}.` };
}

export interface CloseComparison {
  kind: "separate_comparison";
  original: CloseIdentity;
  view: Timeframe;
  /** The view's latest completed close at the decision, or null when the view has none. */
  viewClose: CloseIdentity | null;
  note: string;
}

/** Ask to judge this view's own latest completed close instead. The original
 *  stays as it was; the answer is a different comparison with its own close. */
export function lessonSeparateComparison(side: LessonSide, view: Timeframe): CloseComparison {
  const original = lessonTestedClose(side);
  const done = lessonViewBars(side, view).filter((b) => b.complete);
  const last = done.length ? done[done.length - 1] : null;
  const viewClose = last ? { timeframe: view, closedAtMs: last.closeMs, price: last.close } : null;
  const note = viewClose
    ? `Separate comparison: ${describeClose(viewClose)}. The tested close stays ${describeClose(original)}.`
    : `Separate comparison: this ${view} view has no completed close by the decision. The tested close stays ${describeClose(original)}.`;
  return { kind: "separate_comparison", original, view, viewClose, note };
}
