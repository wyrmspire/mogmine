import {
  equityIndexSessionBounds, indexSessionCandles, offsetSessionDate, previousRegularSessionDate,
  readSessionWindow, sessionDate, sessionWeekMonday,
} from "./session.ts";
import { snapToTick, specFor, TIMEFRAME_MINUTES } from "./trades.ts";
import type { Candle, Timeframe } from "./trades.ts";

type Anchor = "globex" | "rth";

interface SettlementCandle extends Pick<Candle, "close"> {
  /** Normalize the daily candle to its settlement session date before passing it in. */
  sessionDate: string;
  availableAt: number;
}

/** Explicit coverage policies for callers that require complete bars or the VW-2 Globex tolerance. */
export type GapPolicy = "complete" | "globex-tolerant";

export interface SessionIndicatorOptions {
  symbol: "MES" | "MNQ";
  timeframe: Timeframe;
  asOf: number;
  anchor: Anchor;
  settlement?: SettlementCandle;
  /** `available` (default) draws from available bars and flags incomplete coverage. */
  gapPolicy?: GapPolicy | "available";
}

const MINUTE_MS = 60_000;
const VALUE_AREA_FRACTION = 0.7;
/** VW-2: limits on the total missing share and longest continuous gap. */
export const VWAP_TOLERANCE = { maxMissingShare: 0.03, maxGapMinutes: 15 } as const;
// Prior-day extremes are scope-explicit, as in lib/levels.ts: `_globex` spans the whole prior
// Globex session, `_rth` only its RTH hours. No bare `pdh`/`pdl` exists.
const LABELS = {
  pdh_globex: "PDH Globex", pdl_globex: "PDL Globex", pdh_rth: "PDH RTH", pdl_rth: "PDL RTH",
  pdc: "PDC", onh: "ONH", onl: "ONL",
  week_high: "Wk high", week_low: "Wk low", poc: "POC", vah: "VAH", val: "VAL",
} as const;
type LevelKey = keyof typeof LABELS;

interface Level {
  key: LevelKey;
  label: (typeof LABELS)[LevelKey];
  price: number;
  priceTicks: number;
  /** Open of the candle that set an extreme, or the timestamp of a non-extreme calculation. */
  formedAt: number;
  /** Close of the last candle needed to confirm the level, or the settlement's availability. */
  availableAt: number;
  partial?: boolean;
}

type Window = ReturnType<typeof readSessionWindow>;

export interface VwapPoint {
  /** The candle close time in UTC milliseconds, when its OHLCV becomes usable. */
  time: number;
  value: number;
  /** True when the anchored window is incomplete. */
  partial?: boolean;
}

export interface VwapBandPoint extends VwapPoint {
  upper1: number;
  lower1: number;
  upper2: number;
  lower2: number;
}

export interface EmaPoint { time: number; value: number }
export interface ValueArea { poc: number; vah: number; val: number }
export interface OpeningRange {
  minutes: 15 | 30; high: number; low: number; from: number; to: number;
  /** True only when every expected bar of the window is present, the first bar at the open and
   * the last ending at the window close. False marks a developing range (window still open at
   * the caller's as-of) or a gappy one (bars missing) - consumers must not present it as final. */
  complete: boolean;
}

/** The one calculation version every surface reports for session VWAP/bands. Bump only with the maths. */
export const SESSION_INDICATORS_CALC_VERSION = "session-indicators-v1";

/**
 * The one bar-alignment rule for computed points, shared by the interactive chart and the SVG easel.
 * `points` and `bars` must be time-sorted; a point's `time` is when it becomes known (its bar close).
 * Each displayed bar takes the latest point known by its own close - never a later one, so no lookahead.
 * With `carry`, that point is held across bars that emit no point of their own (the easel's dense series).
 * Without it, a bar whose latest known point fell before the bar opened gets null (the interactive line
 * only draws a value inside the bar it belongs to). The policy difference is deliberate and pinned in
 * indicator-engine-package.test.ts; the alignment maths underneath is this one function.
 */
export function alignPointsToBars<T extends { time: number }>(
  points: readonly T[],
  bars: readonly Pick<Candle, "time">[],
  barMs: number,
  carry: boolean,
): Array<T | null> {
  const out: Array<T | null> = [];
  let i = 0;
  for (const bar of bars) {
    const close = bar.time + barMs;
    while (i < points.length && points[i].time <= close) i += 1;
    const known = points[i - 1];
    out.push(known && (carry || known.time > bar.time) ? known : null);
  }
  return out;
}

/** The shared bar-series VWAP core. HLC3 and volume-weighted population variance are intentional. */
export function vwapBandsSeries(bars: readonly Candle[], barMs: number): VwapBandPoint[] {
  return sessionVwap(bars, barMs);
}

/** Generic EMA recipe shared by the SVG renderer and the interactive EMA-200 wrapper. */
export function emaSeries(bars: readonly Pick<Candle, "time" | "close">[], period: number): Array<EmaPoint | null> {
  const out: Array<EmaPoint | null> = bars.map(() => null);
  if (!Number.isInteger(period) || period < 1 || bars.length < period) return out;
  const alpha = 2 / (period + 1);
  let ema = bars.slice(0, period).reduce((sum, bar) => sum + bar.close, 0) / period;
  out[period - 1] = { time: bars[period - 1].time, value: ema };
  for (let i = period; i < bars.length; i += 1) {
    ema = bars[i].close * alpha + ema * (1 - alpha);
    out[i] = { time: bars[i].time, value: ema };
  }
  return out;
}

/** Cumulative VWAP from the first bar in the supplied week window. Caller supplies the Monday-open window. */
export function weeklyVwap(bars: readonly Candle[], barMs: number): VwapBandPoint[] { return sessionVwap(bars, barMs); }

/** Overnight VWAP is deliberately bounded to Globex open through RTH open; the RTH-open bar is excluded. */
export function overnightVwap(bars: readonly Candle[], barMs: number, globexOpen: number, rthOpen: number): VwapBandPoint[] {
  return sessionVwap(bars.filter((bar) => bar.time >= globexOpen && bar.time + barMs <= rthOpen), barMs);
}

/** OHLCV value-area approximation: each full bar's volume is assigned to its HLC3 tick. */
export function valueArea(bars: readonly Candle[], tickSize: number): ValueArea | null { return volumeProfile(bars, tickSize); }

/** High/low of the first N minutes after the RTH open. Only complete bars inside the window count.
 * The result carries its completeness: the window is complete when the expected bar count is
 * present, the first bar opens at the RTH open and the last ends at the window close. */
export function openingRange(bars: readonly Candle[], rthOpen: number, barMs: number, minutes: 15 | 30): OpeningRange | null {
  const to = rthOpen + minutes * MINUTE_MS;
  const selected = bars.filter((bar) => bar.time >= rthOpen && bar.time + barMs <= to);
  if (!selected.length) return null;
  const expected = (minutes * MINUTE_MS) / barMs;
  const complete = Number.isInteger(expected) && selected.length === expected
    && Math.min(...selected.map((bar) => bar.time)) === rthOpen
    && Math.max(...selected.map((bar) => bar.time + barMs)) === to;
  return { minutes, high: Math.max(...selected.map((bar) => bar.high)), low: Math.min(...selected.map((bar) => bar.low)), from: rthOpen, to, complete };
}

function mergeWindows(windows: readonly Window[]): Window {
  const coverages = windows.map(({ coverage }) => coverage);
  return {
    bars: windows.flatMap(({ bars }) => bars),
    coverage: {
      from: coverages[0].from,
      to: coverages[coverages.length - 1].to,
      expectedBars: coverages.reduce((sum, coverage) => sum + coverage.expectedBars, 0),
      presentBars: coverages.reduce((sum, coverage) => sum + coverage.presentBars, 0),
      complete: coverages.every((coverage) => coverage.complete),
    },
  };
}

interface GapMetrics {
  missingBars: number;
  longestGapMin: number;
  /** Missing expected bars that open at or after the RTH open and end by the RTH close or the cutoff. */
  rthMissingBars: number;
}

/** Walks the expected grid, so a bar that is present but malformed counts as missing. */
function gapMetrics({ bars, coverage }: Window, barMs: number, rthOpen: number, rthEnd: number): GapMetrics {
  const present = new Set(bars.map(({ time }) => time));
  const first = Math.ceil(coverage.from / barMs) * barMs;
  let missingBars = 0;
  let rthMissingBars = 0;
  let run = 0;
  let longestRun = 0;
  for (let i = 0; i < coverage.expectedBars; i += 1) {
    const time = first + i * barMs;
    if (present.has(time)) {
      run = 0;
      continue;
    }
    missingBars += 1;
    run += 1;
    longestRun = Math.max(longestRun, run);
    if (time >= rthOpen && time + barMs <= rthEnd) rthMissingBars += 1;
  }
  return { missingBars, longestGapMin: longestRun * barMs / MINUTE_MS, rthMissingBars };
}

function typicalPrice(bar: Candle): number {
  return (bar.high + bar.low + bar.close) / 3;
}

function sessionVwap(bars: readonly Candle[], barMs: number): VwapBandPoint[] {
  let volume = 0;
  let value = 0;
  let m2 = 0;
  const points: VwapBandPoint[] = [];
  for (const bar of bars) {
    if (Number.isFinite(bar.volume) && bar.volume > 0) {
      const tp = typicalPrice(bar);
      const delta = tp - value;
      volume += bar.volume;
      value += delta * (bar.volume / volume);
      m2 += bar.volume * delta * (tp - value);
    }
    if (volume > 0) {
      const stdev = Math.sqrt(Math.max(0, m2 / volume));
      points.push({
        time: bar.time + barMs,
        value,
        upper1: value + stdev,
        lower1: value - stdev,
        upper2: value + 2 * stdev,
        lower2: value - 2 * stdev,
      });
    }
  }
  return points;
}

/** OHLCV estimate using a single HLC3 tick per bar and an outward expansion from POC. */
function volumeProfile(bars: readonly Candle[], tickSize: number) {
  const byTick = new Map<number, number>();
  let total = 0;
  for (const bar of bars) {
    if (bar.volume === 0) continue;
    const tick = Math.round(typicalPrice(bar) / tickSize);
    byTick.set(tick, (byTick.get(tick) ?? 0) + bar.volume);
    total += bar.volume;
  }
  if (total === 0) return null;

  const rows = [...byTick].sort(([a], [b]) => a - b);
  const poc = rows.reduce((peak, [, volume], i) => volume > rows[peak][1] ? i : peak, 0);
  let low = poc;
  let high = poc;
  let included = rows[poc][1];
  const target = total * VALUE_AREA_FRACTION;
  while (included < target && (low > 0 || high < rows.length - 1)) {
    if ((rows[low - 1]?.[1] ?? -1) >= (rows[high + 1]?.[1] ?? -1)) included += rows[--low][1];
    else included += rows[++high][1];
  }
  return { poc: rows[poc][0] * tickSize, val: rows[low][0] * tickSize, vah: rows[high][0] * tickSize };
}

/**
 * One point-in-time calculation over native candles from a single MES or MNQ series.
 * Coverage uses the regular weekday calendar, including when holiday or early-close bars are absent.
 */
export function computeSessionIndicators(candles: readonly Candle[], options: SessionIndicatorOptions) {
  const { symbol, timeframe, asOf, anchor, settlement, gapPolicy = "available" } = options;
  const spec = specFor(symbol);
  const barMs = TIMEFRAME_MINUTES[timeframe] * MINUTE_MS;
  if (!spec || !barMs || !Number.isFinite(new Date(asOf).getTime())) return null;

  const index = indexSessionCandles(candles);
  const date = sessionDate(asOf);
  const monday = sessionWeekMonday(date);
  const priorDate = previousRegularSessionDate(date);
  const today = equityIndexSessionBounds(date);
  const prior = equityIndexSessionBounds(priorDate);
  const read = (from: number, to: number) => readSessionWindow(index, from, to, asOf, barMs);
  const previousDay = read(prior.open, prior.close);
  const previousRth = read(prior.rthOpen, prior.rthClose);
  const overnight = read(today.open, today.rthOpen);
  const anchored = anchor === "rth" ? read(today.rthOpen, today.rthClose) : read(today.open, today.close);
  const weekWindows: Window[] = [];
  for (let day = monday; day <= date; day = offsetSessionDate(day, 1)) {
    const bounds = day === date ? today : equityIndexSessionBounds(day);
    weekWindows.push(read(bounds.open, bounds.close));
  }
  const week = mergeWindows(weekWindows);

  const levels: Level[] = [];
  const add = (key: LevelKey, value: number, formedAt: number, availableAt = formedAt, partial = false) => {
    const price = snapToTick(value, symbol);
    if (price !== null) levels.push({ key, label: LABELS[key], price, priceTicks: Math.round(price / spec.tickSize), formedAt, availableAt, ...(partial ? { partial: true } : {}) });
  };
  const addExtremes = ({ bars, coverage }: Window, highKey: LevelKey, lowKey: LevelKey) => {
    if (!bars.length) return;
    const high = bars.reduce((max, bar) => bar.high > max.high ? bar : max);
    const low = bars.reduce((min, bar) => bar.low < min.low ? bar : min);
    const availableAt = bars[bars.length - 1].time + barMs;
    add(highKey, high.high, high.time, availableAt, !coverage.complete);
    add(lowKey, low.low, low.time, availableAt, !coverage.complete);
  };
  if (previousDay.coverage.complete && previousDay.coverage.to === prior.close) addExtremes(previousDay, "pdh_globex", "pdl_globex");
  if (previousRth.coverage.complete && previousRth.coverage.to === prior.rthClose) addExtremes(previousRth, "pdh_rth", "pdl_rth");
  if (overnight.coverage.expectedBars > 0 && overnight.coverage.to === today.rthOpen
    && (overnight.coverage.complete || overnight.bars.length > 0)) addExtremes(overnight, "onh", "onl");
  if (week.coverage.complete && week.coverage.expectedBars > 0 && week.coverage.to === anchored.coverage.to) addExtremes(week, "week_high", "week_low");
  if (settlement?.sessionDate === priorDate && Number.isFinite(settlement.availableAt) && settlement.availableAt <= asOf) {
    add("pdc", settlement.close, settlement.availableAt);
  }

  const gaps = gapMetrics(anchored, barMs, today.rthOpen, Math.min(today.rthClose, asOf));
  // Week gaps are counted per session window: the merged week spans the daily maintenance
  // break, which is not missing data.
  const weekGapParts = weekWindows.map((window) => gapMetrics(window, barMs, today.rthOpen, Math.min(today.rthClose, asOf)));
  const weekGaps = {
    missingBars: weekGapParts.reduce((sum, part) => sum + part.missingBars, 0),
    longestGapMin: Math.max(0, ...weekGapParts.map((part) => part.longestGapMin)),
  };
  const volumesUsable = anchored.bars.every(({ volume }) => Number.isFinite(volume) && volume >= 0);
  const partial = !anchored.coverage.complete;
  const tolerated = anchor === "globex" && gapPolicy === "globex-tolerant" && anchored.coverage.expectedBars > 0
    && gaps.missingBars / anchored.coverage.expectedBars <= VWAP_TOLERANCE.maxMissingShare
    && gaps.longestGapMin <= VWAP_TOLERANCE.maxGapMinutes && gaps.rthMissingBars === 0;
  const vwapBands = (!partial || tolerated || gapPolicy === "available") && volumesUsable
    ? sessionVwap(anchored.bars, barMs) : [];
  if (partial) for (const point of vwapBands) point.partial = true;
  const vwap: VwapPoint[] = vwapBands.map(({ time, value, partial }) => ({ time, value, ...(partial ? { partial: true } : {}) }));
  const strictUsable = anchored.coverage.complete && volumesUsable;
  const profile = (strictUsable || (!anchored.coverage.complete && anchored.bars.length > 0)) && volumesUsable && anchored.bars.some(({ volume }) => volume > 0)
    ? volumeProfile(anchored.bars, spec.tickSize) : null;
  const weekVwap = week.bars.length && volumesUsable ? weeklyVwap(week.bars, barMs) : [];
  // A week with missing bars (an earlier session not loaded, a gap) anchors from what is present;
  // say so on every point instead of presenting it as the full-week VWAP.
  if (!week.coverage.complete) for (const point of weekVwap) point.partial = true;
  const overnightVwapPoints = overnight.bars.length && volumesUsable
    ? overnightVwap(overnight.bars, barMs, today.open, today.rthOpen) : [];
  const openingRange15 = openingRange(anchored.bars, today.rthOpen, barMs, 15);
  const openingRange30 = openingRange(anchored.bars, today.rthOpen, barMs, 30);
  const lastBar = anchored.bars.at(-1);
  if (profile && lastBar) {
    const formedAt = lastBar.time + barMs;
    add("poc", profile.poc, formedAt, formedAt, !anchored.coverage.complete);
    add("vah", profile.vah, formedAt, formedAt, !anchored.coverage.complete);
    add("val", profile.val, formedAt, formedAt, !anchored.coverage.complete);
  }

  return {
    calcVersion: SESSION_INDICATORS_CALC_VERSION,
    symbol, sessionDate: date, previousSessionDate: priorDate, asOf, anchor, timeframe,
    coverage: {
      anchored: { ...anchored.coverage, ...gaps, approximate: partial && vwap.length > 0, partial },
      previousDay: { ...previousDay.coverage, partial: !previousDay.coverage.complete },
      previousRth: { ...previousRth.coverage, partial: !previousRth.coverage.complete },
      overnight: { ...overnight.coverage, partial: !overnight.coverage.complete },
      week: { ...week.coverage, missingBars: weekGaps.missingBars, longestGapMin: weekGaps.longestGapMin, partial: !week.coverage.complete },
    },
    vwap, vwapBands, weeklyVwap: weekVwap, overnightVwap: overnightVwapPoints,
    valueArea: profile, openingRange: { fifteen: openingRange15, thirty: openingRange30 }, levels,
  };
}

/** Signed distance from VWAP. Positive values are above VWAP. */
export function vwapDistance(price: number, vwap: number | null) {
  if (vwap === null || !Number.isFinite(price) || !Number.isFinite(vwap)) return null;
  const points = price - vwap;
  return { points, percent: vwap === 0 ? null : points / Math.abs(vwap) * 100 };
}

/** Endpoint slope over the requested number of bar intervals, in points per minute. */
export function vwapSlope(points: readonly VwapPoint[], lookbackBars: number) {
  if (!Number.isInteger(lookbackBars) || lookbackBars < 1 || lookbackBars >= points.length) return null;
  const first = points[points.length - 1 - lookbackBars];
  const last = points[points.length - 1];
  const minutes = (last.time - first.time) / MINUTE_MS;
  const change = last.value - first.value;
  if (!Number.isFinite(minutes) || minutes <= 0 || !Number.isFinite(change)) return null;
  return { pointsPerMinute: change / minutes, direction: change > 0 ? "up" : change < 0 ? "down" : "flat" } as const;
}

type PriceLevel<Key extends string> = { key: Key; hidden?: boolean }
  & ({ price: number } | { price_low: number; price_high: number });

/** Signed points to each level's nearest edge. A hit on a level or inside a range is zero. */
export function pricePosition<Key extends string>(price: number, levels: readonly PriceLevel<Key>[]) {
  if (!Number.isFinite(price)) return null;
  type Distance = { key: Key; points: number };
  const distances: Distance[] = [];
  let nearestAbove: Distance | null = null;
  let nearestBelow: Distance | null = null;
  for (const level of levels) {
    if (level.hidden) continue;
    const low = "price" in level ? level.price : level.price_low;
    const high = "price" in level ? level.price : level.price_high;
    if (!Number.isFinite(low) || !Number.isFinite(high) || low > high) continue;
    const points = price < low ? low - price : price > high ? high - price : 0;
    const distance = { key: level.key, points };
    distances.push(distance);
    if (points > 0 && (nearestAbove === null || points < nearestAbove.points)) nearestAbove = distance;
    if (points < 0 && (nearestBelow === null || points > nearestBelow.points)) nearestBelow = distance;
  }
  return { nearestAbove, nearestBelow, distances };
}
