// Turns the sweep & reclaim teaching lesson into a document for the one
// chart renderer (lib/chart-svg), the way lib/scenario/drill-chart.ts does
// for drill cards. Pure; runs in the browser. The lesson's own numbers
// (lib/teaching-lesson) stay the single source for the level, the plan and
// the anchors — this file only decides how they are drawn, so the lesson
// inherits the shared chart grammar and the indicator layers instead of
// hand-drawing its own chart.
import type { ChartDocument } from "./chart-svg/document.ts";
import { renderChartSvg } from "./chart-svg/render.ts";
import { TIMEFRAME_MINUTES } from "./trades.ts";
import type { Candle, Timeframe } from "./trades.ts";
import { aggregateCandlesWithMeta } from "./candle-aggregation.ts";
import {
  ANCHORS,
  SPECIMEN_VOLUMES,
  evaluateLesson,
  lessonCandles,
  lessonPrice,
  type AnchorLetter,
  type LessonDials,
  type LessonSide,
} from "./teaching-lesson.ts";

/** 08:30 CT on a winter Monday is 14:30 UTC. The specimen is synthetic;
 *  the date only gives the bars clock times to sit on. */
export const LESSON_START_MS = Date.UTC(2026, 0, 5, 14, 30);
const BAR_MS = 5 * 60_000;
const VISIBLE_BARS = 19;
/** The decision instant: the last visible bar has just closed (10:05 CT). */
export const LESSON_DECISION_MS = LESSON_START_MS + VISIBLE_BARS * BAR_MS;
const FUTURE_BARS = 5;

const iso = (ms: number) => new Date(ms).toISOString();
const barAt = (i: number) => LESSON_START_MS + i * BAR_MS;

/** The lesson's price tuples as renderer candles. Future bars join only
 *  after the reveal, and carry no volume: their volume was never part of
 *  the specimen, so none is invented for them. */
export function lessonBars(side: LessonSide, revealed: boolean): Candle[] {
  const visible = lessonCandles(side).map(([open, high, low, close], i) => ({
    time: barAt(i), open, high, low, close, volume: SPECIMEN_VOLUMES[i],
  }));
  if (!revealed) return visible;
  const future = lessonCandles(side, true).map(([open, high, low, close], i) => ({
    time: barAt(VISIBLE_BARS + i), open, high, low, close, volume: 0,
  }));
  return [...visible, ...future];
}

export interface LessonPictureArgs {
  side: LessonSide;
  anchorLetter: AnchorLetter;
  dials: LessonDials;
  revealed: boolean;
  /** Candles, volume, VWAP and the prior level only: nothing that names the setup, its side or its plan. */
  blind?: boolean;
  width: number;
  height: number;
  /** View timeframe (finding 4-4). Default 5m draws exactly what it always drew.
   *  A coarser view draws only buckets completed by the decision, so a bar still
   *  forming is never shown as a close. A finer view cannot be built from 5m
   *  bars, so it draws the 5m picture and the identity line says so. */
  timeframe?: Timeframe;
}

/** The lesson chart, drawn by the shared renderer. Before the reveal the
 *  future bars are simply not in the picture and their slots stay empty;
 *  the plan (entry, stop, target) is drawn from the decision line because
 *  a plan is not an outcome. */
/** Lesson bars on a coarser view: completed buckets only. Before the reveal a
 *  bucket counts only if it ended by the decision. */
export function lessonViewCandles(side: LessonSide, revealed: boolean, timeframe: Timeframe): Candle[] {
  const viewMin = TIMEFRAME_MINUTES[timeframe];
  return aggregateCandlesWithMeta(lessonBars(side, revealed), timeframe, { sourceMinutes: 5 })
    .filter((m) => m.complete && (revealed || m.candle.time + viewMin * 60_000 <= LESSON_DECISION_MS))
    .map((m) => m.candle);
}

export function lessonPicture({ side, anchorLetter, dials, revealed, blind = false, width, height, timeframe = "5m" }: LessonPictureArgs): string {
  const read = evaluateLesson(side, anchorLetter, dials, revealed);
  const coarser = TIMEFRAME_MINUTES[timeframe] > 5;
  const bars = coarser ? lessonViewCandles(side, revealed, timeframe) : lessonBars(side, revealed);
  const doc: ChartDocument = {
    symbol: "MES", timeframe: coarser && timeframe === "15m" ? "15m" : "5m", theme: "dark",
    from: iso(barAt(0)), to: iso(barAt(VISIBLE_BARS + FUTURE_BARS)), width, height,
    decision_at: iso(LESSON_DECISION_MS),
    layers: {
      candles: true, volume: "overlay", vwap: true, vwap_bands: true,
      levels: [
        { price: read.level, label: read.levelLabel, role: blind ? "neutral" : side === "short" ? "resistance" : "support" },
        ...(blind ? [] : [{ price: read.obstacle, label: "First obstacle", role: "neutral" as const, truth: "plan" as const }]),
      ],
      positions: blind ? [] : [{
        side, entry: read.ref, entry_at: iso(LESSON_DECISION_MS),
        stop: read.stop, target: read.target, truth: "plan",
      }],
      annotations: blind ? [] : ANCHORS.map((a) => ({
        at: iso(barAt(a.barIndex)), price: lessonPrice(side, a.price),
        text: a.letter === anchorLetter ? `${a.letter} stop anchor` : a.letter,
        truth: "annotation" as const,
      })),
    },
  };
  return renderChartSvg(doc, bars, {
    compactHeader: true,
    futureSlots: revealed ? 0 : FUTURE_BARS,
    // Even the price range would hint at where the plan points.
    scalePrices: blind ? [read.level] : [read.level, read.obstacle, read.stop, read.target],
  })
    // The renderer describes its candles as archived. These are not.
    .replace(/<desc>[\s\S]*?<\/desc>/, "<desc>Synthetic teaching specimen - not market data, not a trade.</desc>");
}
