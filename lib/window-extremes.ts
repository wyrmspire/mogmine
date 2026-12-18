/**
 * Shared pure window-extremes primitive (front-4 S1, 2026-12-18 audit).
 * Both level modules reduce a bar window to its high/low and the times those
 * extremes occurred. That reduction lives here, once. Coverage policy does
 * NOT live here: lib/levels.ts withholds a level on any window gap, and the
 * Strategy Lab marks a level approx within its own tolerance — each module
 * keeps its own policy and calls this helper only for the arithmetic.
 * Tie rule: the FIRST bar wins an equal extreme (strict > / <), matching the
 * original lib/levels.ts reduce.
 */
export interface ExtremeAccumulator {
  add: (high: number, low: number, time?: number) => void;
  /** -Infinity / +Infinity while nothing has been added. */
  high: number;
  low: number;
  highTime?: number;
  lowTime?: number;
  count: number;
}

export function createExtremeAccumulator(): ExtremeAccumulator {
  const acc: ExtremeAccumulator = {
    high: -Infinity,
    low: Infinity,
    count: 0,
    add(high: number, low: number, time?: number) {
      if (acc.count === 0 || high > acc.high) { acc.high = high; acc.highTime = time; }
      if (acc.count === 0 || low < acc.low) { acc.low = low; acc.lowTime = time; }
      acc.count += 1;
    },
  };
  return acc;
}

export function windowExtremes<T extends { high: number; low: number; time: number }>(
  bars: readonly T[],
): { high: number; highTime: number; low: number; lowTime: number } | undefined {
  const first = bars[0];
  if (!first) return undefined;
  const acc = createExtremeAccumulator();
  for (const bar of bars) acc.add(bar.high, bar.low, bar.time);
  return { high: acc.high, highTime: acc.highTime as number, low: acc.low, lowTime: acc.lowTime as number };
}
