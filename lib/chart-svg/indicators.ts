// Viewport-independent indicators (docs/34 P0-3). VWAP and EMA are computed over warm-up bars plus the visible window, then
// only the visible part is drawn, so the value at a timestamp does not depend on where the chart starts. The maths are the
// repo's: session VWAP resets per session date (the session-indicators.ts globex anchor, typical price weighted by volume) and
// the EMA is SMA-seeded with alpha 2/(period+1) (lib/ema.ts). Both are cross-checked against those modules in the tests.
import { equityIndexSessionBounds, sessionDate } from "../session.ts";
import type { Candle } from "../trades.ts";
import { emaSeries, sessionVwap } from "./geometry.ts";

export const VWAP_CALC_VERSION = "session-indicators-v1";
export const EMA_SERIES_CALC_VERSION = "ema-sma-seed-v1";
/** The EMA needs this many periods of history before a value is trusted (seed error decays as (1-alpha)^n). */
export const EMA_WARMUP_PERIODS = 3;

export interface WarmupNeed {
  /** Bars wanted before the first visible bar for the EMA. 0 when no EMA is drawn. */
  emaBars: number;
  vwap: boolean;
}

export function warmupNeed(layers: { vwap?: boolean; ema?: number[] }): WarmupNeed {
  const longest = Math.max(0, ...(layers.ema ?? []));
  return { emaBars: longest * EMA_WARMUP_PERIODS, vwap: layers.vwap === true };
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
  if (!need.vwap && need.emaBars === 0) return { bars: [], complete: true };
  const sorted = [...prior].filter((b) => b.time < firstVisible).sort((a, b) => a.time - b.time);
  const starts: number[] = [];
  if (need.vwap) starts.push(sessionOpenOf(firstVisible));
  if (need.emaBars > 0 && sorted.length > 0) starts.push(sessionOpenOf(sorted[Math.max(0, sorted.length - need.emaBars)].time));
  if (need.emaBars > 0 && anchor !== undefined) starts.push(anchor);
  const from = anchor !== undefined && need.emaBars > 0 ? Math.min(anchor, ...(need.vwap ? [sessionOpenOf(firstVisible)] : [])) : Math.min(...starts);
  return { bars: sorted.filter((b) => b.time >= from), complete: need.emaBars === 0 || sorted.length >= need.emaBars };
}

export interface IndicatorSeries {
  vwap: Array<number | null> | null;
  ema: Array<{ period: number; values: Array<number | null> }>;
}

/** Indicator values for the visible bars only, computed over warm-up + visible. */
export function computeIndicators(warmup: readonly Candle[], visible: readonly Candle[], layers: { vwap?: boolean; ema?: number[] }, vwapUsable: boolean): IndicatorSeries {
  const all = [...warmup, ...visible];
  const cut = warmup.length;
  return {
    vwap: layers.vwap && vwapUsable ? sessionVwap(all).slice(cut) : null,
    ema: (layers.ema ?? []).map((period) => ({ period, values: emaSeries(all, period).slice(cut) })),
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
