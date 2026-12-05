// Viewport-independent indicators (docs/34 P0-3). VWAP and EMA are computed over warm-up bars plus the visible window, then
// only the visible part is drawn, so the value at a timestamp does not depend on where the chart starts. The maths are the
// repo's: session VWAP resets per session date (the session-indicators.ts globex anchor, typical price weighted by volume) and
// the EMA is SMA-seeded with alpha 2/(period+1) (lib/ema.ts). Both are cross-checked against those modules in the tests.
import { equityIndexSessionBounds, sessionDate, sessionWeekMonday } from "../session.ts";
import type { Candle } from "../trades.ts";
import { emaSeries, vwapBandsSeries } from "../session-indicators.ts";
import type { VwapBandPoint } from "../session-indicators.ts";
import { TIMEFRAME_MINUTES } from "../trades.ts";

export const VWAP_CALC_VERSION = "session-indicators-v1";
export const EMA_SERIES_CALC_VERSION = "ema-sma-seed-v1";
/** The EMA needs this many periods of history before a value is trusted (seed error decays as (1-alpha)^n). */
export const EMA_WARMUP_PERIODS = 3;

export interface WarmupNeed {
  /** Bars wanted before the first visible bar for the EMA. 0 when no EMA is drawn. */
  emaBars: number;
  vwap: boolean;
  weeklyVwap?: boolean;
  overnightVwap?: boolean;
  valueArea?: boolean;
  openingRange?: boolean;
}

export function warmupNeed(layers: { vwap?: boolean; vwap_bands?: boolean; weekly_vwap?: boolean; overnight_vwap?: boolean; value_area?: boolean; opening_range?: number | boolean; ema?: number[] }): WarmupNeed {
  const longest = Math.max(0, ...(layers.ema ?? []));
  return { emaBars: longest * EMA_WARMUP_PERIODS, vwap: layers.vwap === true || layers.vwap_bands === true, weeklyVwap: layers.weekly_vwap === true,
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
  if (!need.vwap && !need.weeklyVwap && !need.overnightVwap && !need.valueArea && !need.openingRange && need.emaBars === 0) return { bars: [], complete: true };
  const sorted = [...prior].filter((b) => b.time < firstVisible).sort((a, b) => a.time - b.time);
  const starts: number[] = [];
  if (need.vwap) starts.push(sessionOpenOf(firstVisible));
  const weekOpen = need.weeklyVwap ? equityIndexSessionBounds(sessionWeekMonday(sessionDate(firstVisible))).open : undefined;
  if (weekOpen !== undefined) starts.push(weekOpen);
  if (need.emaBars > 0 && sorted.length > 0) starts.push(sessionOpenOf(sorted[Math.max(0, sorted.length - need.emaBars)].time));
  if (need.emaBars > 0 && anchor !== undefined) starts.push(anchor);
  const from = anchor !== undefined && need.emaBars > 0 ? Math.min(anchor, ...(need.vwap ? [sessionOpenOf(firstVisible)] : [])) : Math.min(...starts);
  const emaMet = need.emaBars === 0 || sorted.length >= need.emaBars;
  const weekMet = weekOpen === undefined || (sorted.length > 0 && sorted[0].time <= weekOpen);
  return { bars: sorted.filter((b) => b.time >= from), complete: emaMet && weekMet };
}

export interface IndicatorSeries {
  vwap: Array<number | null> | null;
  vwapBands: Array<{ upper1: number; lower1: number; upper2: number; lower2: number } | null> | null;
  ema: Array<{ period: number; values: Array<number | null> }>;
}

/** Engine VWAP band point known at each bar of the stream: one cumulative pass per session date
 * (the engine vwapBandsSeries over that session window), carried forward across bars that emit
 * no point of their own, so a bar holds the last point known by its close. */
function sessionBandSeries(all: readonly Candle[], barMs: number): Array<VwapBandPoint | null> {
  const out: Array<VwapBandPoint | null> = all.map(() => null);
  let start = 0;
  for (let i = 1; i <= all.length; i += 1) {
    if (i < all.length && sessionDate(all[i].time) === sessionDate(all[start].time)) continue;
    const points = vwapBandsSeries(all.slice(start, i), barMs);
    let p = 0;
    let last: VwapBandPoint | null = null;
    for (let j = start; j < i; j += 1) {
      while (p < points.length && points[p].time <= all[j].time + barMs) { last = points[p]; p += 1; }
      out[j] = last;
    }
    start = i;
  }
  return out;
}

/** Indicator values for the visible bars only, computed over warm-up + visible. */
export function computeIndicators(warmup: readonly Candle[], visible: readonly Candle[], layers: { vwap?: boolean; vwap_bands?: boolean; ema?: number[] }, vwapUsable: boolean, timeframe: keyof typeof TIMEFRAME_MINUTES = "1m"): IndicatorSeries {
  const all = [...warmup, ...visible];
  const cut = warmup.length;
  const barMs = TIMEFRAME_MINUTES[timeframe] * 60_000;
  const bands = (layers.vwap || layers.vwap_bands) && vwapUsable ? sessionBandSeries(all, barMs).slice(cut) : null;
  return {
    vwap: layers.vwap ? (bands?.map((point) => point?.value ?? null) ?? null) : null,
    vwapBands: bands?.map((point) => point ? { upper1: point.upper1, lower1: point.lower1, upper2: point.upper2, lower2: point.lower2 } : null) ?? null,
    ema: (layers.ema ?? []).map((period) => ({ period, values: emaSeries(all, period).slice(cut).map((point) => point?.value ?? null) })),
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
