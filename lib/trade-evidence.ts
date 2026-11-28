import { expectedInsideBarTimes, indexSessionCandles } from "./session.ts";
import type { Candle } from "./trades.ts";

export type BarCoverage = "complete" | "partial" | "missing";
export type PricePlausibility = "plausible" | "implausible" | "unverified";

export interface ValidationEvidence {
  coverage: BarCoverage;
  from: number;
  /** Exclusive end, in UTC milliseconds, like `from`. */
  to: number;
  expected_bars: number;
  observed_bars: number;
}

export const VALIDATION_MINUTE_MS = 60_000;
export const FILL_CHECK_WINDOW_MIN = 5;

/** Use only closed, valid bars on the expected one-minute grid. Future minutes still count toward the requested window. */
export function validationWindow(candles: readonly Candle[], symbol: string, from: number, to: number, asOf: number) {
  const expected = expectedInsideBarTimes(from, to, VALIDATION_MINUTE_MS, symbol);
  const index = indexSessionCandles(candles);
  const bars = expected.flatMap((time) => {
    const bar = index.get(time);
    return time + VALIDATION_MINUTE_MS <= asOf && bar && [bar.open, bar.high, bar.low, bar.close].every(Number.isFinite)
      && bar.low <= Math.min(bar.open, bar.close) && bar.high >= Math.max(bar.open, bar.close) ? [bar] : [];
  });
  const evidence: ValidationEvidence = {
    from, to, expected_bars: expected.length, observed_bars: bars.length,
    coverage: bars.length === 0 ? "missing" : bars.length === expected.length ? "complete" : "partial",
  };
  return { bars, evidence };
}

export function fillValidationWindow(candles: readonly Candle[], symbol: string, time: number, asOf: number) {
  const statedBar = Math.floor(time / VALIDATION_MINUTE_MS) * VALIDATION_MINUTE_MS;
  return validationWindow(candles, symbol, statedBar - FILL_CHECK_WINDOW_MIN * VALIDATION_MINUTE_MS,
    statedBar + (FILL_CHECK_WINDOW_MIN + 1) * VALIDATION_MINUTE_MS, asOf);
}

/** The agent's existing 1% advisory band around the observed session extrema. */
export function sessionPricePlausibility(price: number, window: ReturnType<typeof validationWindow>) {
  const range = window.bars.length === 0 ? null : {
    low: Math.min(...window.bars.map((bar) => bar.low)), high: Math.max(...window.bars.map((bar) => bar.high)),
  };
  const status: PricePlausibility = !range || window.evidence.coverage !== "complete" ? "unverified"
    : price < range.low * 0.99 || price > range.high * 1.01 ? "implausible" : "plausible";
  return { range, status };
}
