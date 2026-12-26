// Viewport-independent indicators (docs/34 P0-3). VWAP and EMA are computed over warm-up bars plus the visible window, then
// only the visible part is drawn, so the value at a timestamp does not depend on where the chart starts. The maths are the
// repo's: session VWAP resets per session date (the session-indicators.ts globex anchor, typical price weighted by volume) and
// the EMA is SMA-seeded with alpha 2/(period+1) (lib/ema.ts). Both are cross-checked against those modules in the tests.
import { equityIndexSessionBounds, sessionDate, sessionWeekMonday } from "../session.ts";
import type { Candle } from "../trades.ts";
import { alignPointsToBars, emaSeries, SESSION_INDICATORS_CALC_VERSION, vwapBandsSeries } from "../session-indicators.ts";
import type { VwapBandPoint } from "../session-indicators.ts";
import { TIMEFRAME_MINUTES } from "../trades.ts";
import { computeQqeMomo, QQE_MOMO_DEFAULT_SETTINGS, type QqeMomoPoint, type QqeMomoSettings } from "../qqe-momo.ts";

export const VWAP_CALC_VERSION = SESSION_INDICATORS_CALC_VERSION;
export const EMA_SERIES_CALC_VERSION = "ema-sma-seed-v1";
/** The EMA needs this many periods of history before a value is trusted (seed error decays as (1-alpha)^n). */
export const EMA_WARMUP_PERIODS = 3;
/** Bars the default QQE/MomoTV chain needs before its first point: rsiPeriod + slowFactor + 2*wilderPeriod - 1, wilderPeriod = 2*rsiPeriod - 1 (102 at defaults). */
export function qqeWarmupBars(settings: QqeMomoSettings = QQE_MOMO_DEFAULT_SETTINGS): number {
  const wilderPeriod = settings.rsiPeriod * 2 - 1;
  return settings.rsiPeriod + settings.slowFactor + 2 * wilderPeriod - 1;
}
export type { QqeMomoPoint, QqeMomoSettings };
export { QQE_MOMO_DEFAULT_SETTINGS };

export interface WarmupNeed {
  /** Bars wanted before the first visible bar for the EMA. 0 when no EMA is drawn. */
  emaBars: number;
  /** Bars wanted before the first visible bar for QQE/MomoTV. 0 when QQE is not requested. */
  qqeBars?: number;
  vwap: boolean;
  weeklyVwap?: boolean;
  overnightVwap?: boolean;
  valueArea?: boolean;
  openingRange?: boolean;
}

export function warmupNeed(layers: { vwap?: boolean; vwap_bands?: boolean; weekly_vwap?: boolean; overnight_vwap?: boolean; value_area?: boolean; opening_range?: number | boolean; ema?: number[]; qqe?: boolean | QqeMomoSettings }): WarmupNeed {
  const longest = Math.max(0, ...(layers.ema ?? []));
  const qqeBars = layers.qqe ? qqeWarmupBars(typeof layers.qqe === "object" ? layers.qqe : undefined) : 0;
  return { emaBars: longest * EMA_WARMUP_PERIODS, qqeBars, vwap: layers.vwap === true || layers.vwap_bands === true, weeklyVwap: layers.weekly_vwap === true,
    overnightVwap: layers.overnight_vwap === true, valueArea: layers.value_area === true, openingRange: layers.opening_range !== undefined && layers.opening_range !== false };
}

/** Open of the session that holds `ms` (the Globex session, so it matches the session date VWAP resets on). */
export function sessionOpenOf(ms: number): number {
  return equityIndexSessionBounds(sessionDate(ms)).open;
}

/**
 * Picks the warm-up bars from `prior` (every loaded bar before the window, sorted). The start is snapped to a session open,
 * so two windows inside the same session share the same seed and give identical values. Returns the bars and whether the
 * need was met.
 */
export function selectWarmup(prior: readonly Candle[], firstVisible: number, need: WarmupNeed, anchor?: number): { bars: Candle[]; complete: boolean } {
  if (!need.vwap && !need.weeklyVwap && !need.overnightVwap && !need.valueArea && !need.openingRange && need.emaBars === 0 && (need.qqeBars ?? 0) === 0) return { bars: [], complete: true };
  const sorted = [...prior].filter((b) => b.time < firstVisible).sort((a, b) => a.time - b.time);
  const starts: number[] = [];
  if (need.vwap) starts.push(sessionOpenOf(firstVisible));
  const weekOpen = need.weeklyVwap ? equityIndexSessionBounds(sessionWeekMonday(sessionDate(firstVisible))).open : undefined;
  if (weekOpen !== undefined) starts.push(weekOpen);
  if (need.emaBars > 0 && sorted.length > 0) starts.push(sessionOpenOf(sorted[Math.max(0, sorted.length - need.emaBars)].time));
  if ((need.qqeBars ?? 0) > 0 && sorted.length > 0) starts.push(sessionOpenOf(sorted[Math.max(0, sorted.length - (need.qqeBars ?? 0))].time));
  if (need.emaBars > 0 && anchor !== undefined) starts.push(anchor);
  // The slice starts at the earliest anchor any requested series needs: the week open stays
  // alongside the EMA seed anchor, never replaced by it (a Friday EMA anchor is mid-week, and
  // starting there silently drops Monday/Tuesday out of the weekly VWAP).
  const from = Math.min(...starts);
  const bars = sorted.filter((b) => b.time >= from);
  // Coverage is judged on the bars each series actually receives (the returned slice), not on
  // the unfiltered input: input that reaches Monday does not make the weekly series complete
  // if the slice handed to it starts on Wednesday.
  const emaMet = need.emaBars === 0 || bars.length >= need.emaBars;
  const qqeMet = (need.qqeBars ?? 0) === 0 || bars.length >= (need.qqeBars ?? 0);
  const weekMet = weekOpen === undefined || (bars.length > 0 && bars[0].time <= weekOpen);
  const vwapMet = !need.vwap || firstVisible <= sessionOpenOf(firstVisible) || (bars.length > 0 && bars[0].time <= sessionOpenOf(firstVisible));
  return { bars, complete: emaMet && qqeMet && weekMet && vwapMet };
}

export interface IndicatorCoverage {
  status: "complete" | "cant-tell";
  reason?: "session-truncated" | "no-volume" | "short-history";
  sessionOpenMs?: number;
  firstBarMs?: number;
  barsAvailable?: number;
  barsRequired?: number;
}

export interface ComputeIndicatorOptions {
  requireFullSessionVwap?: boolean;
  source1m?: readonly Candle[];
}

export interface IndicatorSeries {
  vwap: Array<number | null> | null;
  vwapBands: Array<{ upper1: number; lower1: number; upper2: number; lower2: number } | null> | null;
  vwapCoverage: IndicatorCoverage | null;
  ema: Array<{ period: number; values: Array<number | null> }>;
  emaCoverage: Array<{ period: number } & IndicatorCoverage>;
  /** QQE/MomoTV points for the visible bars (null while warming up), or null when not requested. No surface renders this yet. */
  qqe: Array<QqeMomoPoint | null> | null;
  qqeCoverage: IndicatorCoverage | null;
}

/** Engine VWAP band point known at each bar of the stream: one cumulative pass per session date
 * (the engine vwapBandsSeries over that session window), carried forward across bars that emit
 * no point of their own, so a bar holds the last point known by its close. */
function sessionBandSeries(all: readonly Candle[], barMs: number, requireFullSession = false): Array<VwapBandPoint | null> {
  const out: Array<VwapBandPoint | null> = all.map(() => null);
  let start = 0;
  for (let i = 1; i <= all.length; i += 1) {
    if (i < all.length && sessionDate(all[i].time) === sessionDate(all[start].time)) continue;
    const openMs = sessionOpenOf(all[start].time);
    const truncated = all[start].time > openMs;
    if (!(requireFullSession && truncated)) {
      const points = vwapBandsSeries(all.slice(start, i), barMs);
      alignPointsToBars(points, all.slice(start, i), barMs, true)
        .forEach((point, offset) => { out[start + offset] = point; });
    }
    start = i;
  }
  return out;
}

function projectSource1mBands(
  source1m: readonly Candle[],
  visible: readonly Candle[],
  barMs: number,
  requireFullSession: boolean,
): Array<VwapBandPoint | null> {
  const sorted1m = [...source1m].sort((a, b) => a.time - b.time);
  const bands1m = sessionBandSeries(sorted1m, 60_000, requireFullSession);
  const bySession = new Map<string, Array<{ closeMs: number; point: VwapBandPoint | null }>>();
  for (let i = 0; i < sorted1m.length; i += 1) {
    const sess = sessionDate(sorted1m[i].time);
    const list = bySession.get(sess) ?? [];
    list.push({ closeMs: sorted1m[i].time + 60_000, point: bands1m[i] });
    bySession.set(sess, list);
  }
  const out: Array<VwapBandPoint | null> = visible.map(() => null);
  const indicesBySession = new Map<string, number[]>();
  visible.forEach((bar, index) => {
    const sess = sessionDate(bar.time);
    const list = indicesBySession.get(sess) ?? [];
    list.push(index);
    indicesBySession.set(sess, list);
  });
  for (const [sess, indices] of indicesBySession) {
    const entries = (bySession.get(sess) ?? []).map((item) => ({ time: item.closeMs, point: item.point }));
    if (!entries.length) continue;
    alignPointsToBars(entries, indices.map((index) => visible[index]), barMs, true)
      .forEach((entry, offset) => { out[indices[offset]] = entry?.point ?? null; });
  }
  return out;
}

function resolveVwapCoverage(
  source: readonly Candle[],
  visible: readonly Candle[],
  vwapUsable: boolean,
): IndicatorCoverage {
  if (!vwapUsable) return { status: "cant-tell", reason: "no-volume" };
  if (visible.length === 0 || source.length === 0) return { status: "cant-tell", reason: "session-truncated" };
  const targetSession = sessionDate(visible[visible.length - 1].time);
  const sessionBars = source.filter((b) => sessionDate(b.time) === targetSession);
  if (sessionBars.length === 0) return { status: "cant-tell", reason: "session-truncated" };
  const firstBarMs = Math.min(...sessionBars.map((b) => b.time));
  const sessionOpenMs = sessionOpenOf(firstBarMs);
  if (firstBarMs > sessionOpenMs) {
    return { status: "cant-tell", reason: "session-truncated", sessionOpenMs, firstBarMs };
  }
  return { status: "complete", sessionOpenMs, firstBarMs };
}

/** Indicator values for the visible bars only, computed over warm-up + visible. */
export function computeIndicators(
  warmup: readonly Candle[],
  visible: readonly Candle[],
  layers: { vwap?: boolean; vwap_bands?: boolean; ema?: number[]; qqe?: boolean | QqeMomoSettings },
  vwapUsable: boolean,
  timeframe: keyof typeof TIMEFRAME_MINUTES = "1m",
  options: ComputeIndicatorOptions = {},
): IndicatorSeries {
  const all = [...warmup, ...visible];
  const cut = warmup.length;
  const barMs = TIMEFRAME_MINUTES[timeframe] * 60_000;
  const requireFull = Boolean(options.requireFullSessionVwap);
  const wantsVwap = Boolean(layers.vwap || layers.vwap_bands);
  const vwapSource = options.source1m?.length ? options.source1m : all;
  const vwapCoverage = wantsVwap ? resolveVwapCoverage(vwapSource, visible, vwapUsable) : null;
  const bands = wantsVwap && vwapUsable
    ? (options.source1m?.length
      ? projectSource1mBands(options.source1m, visible, barMs, requireFull)
      : sessionBandSeries(all, barMs, requireFull).slice(cut))
    : null;
  const emaPeriods = layers.ema ?? [];
  const qqeSettings = typeof layers.qqe === "object" ? layers.qqe : QQE_MOMO_DEFAULT_SETTINGS;
  const qqeResult = layers.qqe ? computeQqeMomo(all, qqeSettings) : null;
  return {
    vwap: layers.vwap ? (bands?.map((point) => point?.value ?? null) ?? null) : null,
    vwapBands: bands?.map((point) => point ? { upper1: point.upper1, lower1: point.lower1, upper2: point.upper2, lower2: point.lower2 } : null) ?? null,
    vwapCoverage,
    ema: emaPeriods.map((period) => ({ period, values: emaSeries(all, period).slice(cut).map((point) => point?.value ?? null) })),
    emaCoverage: emaPeriods.map((period) => (all.length >= period
      ? { period, status: "complete" as const, barsAvailable: all.length, barsRequired: period }
      : { period, status: "cant-tell" as const, reason: "short-history" as const, barsAvailable: all.length, barsRequired: period })),
    qqe: qqeResult ? qqeResult.points.slice(cut) : null,
    qqeCoverage: qqeResult
      ? (qqeResult.firstPointIndex !== null
        ? { status: "complete" as const, barsAvailable: all.length, barsRequired: qqeWarmupBars(qqeSettings) }
        : { status: "cant-tell" as const, reason: "short-history" as const, barsAvailable: all.length, barsRequired: qqeWarmupBars(qqeSettings) })
      : null,
  };
}

const BARS_PER_SESSION = { "1m": 1380, "5m": 276, "15m": 92 } as const;
const DAY_MS = 86_400_000;

/** The open of the trading session before the one starting at `openMs` (weekends skipped: Monday steps back to Friday). */
function prevSessionOpen(openMs: number): number {
  let day = Date.parse(`${sessionDate(openMs)}T00:00:00Z`) - DAY_MS;
  const weekday = new Date(day).getUTCDay();
  if (weekday === 0) day -= 2 * DAY_MS;
  else if (weekday === 6) day -= DAY_MS;
  return equityIndexSessionBounds(new Date(day).toISOString().slice(0, 10)).open;
}

/**
 * Deterministic EMA seed (W14): the open of the session N trading sessions before the window's first session, with
 * N = ceil(3 * period / bars-per-session) + 1. Stepping session by session (not calendar days) keeps the anchor
 * from collapsing onto the window's own open when a weekend intervenes. Depends only on the first visible bar's
 * session, never on zoom, so windows in the same session share a seed and give identical EMA values. Windows in
 * different sessions differ by the seed's decayed error, (1 - 2/(period+1))^bars, which is below 1e-9 relative
 * after about 60 periods of bars.
 */
export function seedAnchor(firstVisible: number, timeframe: keyof typeof BARS_PER_SESSION, longestPeriod: number): number {
  const n = Math.ceil((EMA_WARMUP_PERIODS * longestPeriod) / BARS_PER_SESSION[timeframe]) + 1;
  let anchor = sessionOpenOf(firstVisible);
  for (let i = 0; i < n; i += 1) anchor = prevSessionOpen(anchor);
  return anchor;
}
