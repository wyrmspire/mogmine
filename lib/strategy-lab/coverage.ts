import type { BarSeries } from "./types.ts";

const MINUTE_MS = 60_000;
export const RECENT_COVERAGE_NOTICE = "Descriptive coverage of 30 UTC minute slots only; market closures are not excluded. This is neither full-session completeness nor research eligibility. Skill-specific coverage gates still apply.";

/** Counts exact minute slots in an already validated series. Never fills or infers bars. */
export function recentCoverage(series: BarSeries, cutoffMs: number) {
  const end = Math.floor(cutoffMs / MINUTE_MS) * MINUTE_MS;
  const start = end - 30 * MINUTE_MS;
  let present = 0;
  let missingVolume = 0;
  let latestClose: number | null = null;
  for (let time = start; time < end; time += MINUTE_MS) {
    const index = series.byTime.get(time);
    if (index === undefined) continue;
    present += 1;
    if (!Number.isFinite(series.volume[index]) || series.volume[index] <= 0) missingVolume += 1;
    latestClose = time + MINUTE_MS;
  }
  return {
    from: new Date(start).toISOString(),
    to: new Date(end).toISOString(),
    cutoff: new Date(cutoffMs).toISOString(),
    minute_slots: 30,
    present_bars: present,
    missing_bars: 30 - present,
    bars_missing_volume: missingVolume,
    latest_close: latestClose === null ? null : new Date(latestClose).toISOString(),
    last_close_age_ms: latestClose === null ? null : cutoffMs - latestClose,
    notice: RECENT_COVERAGE_NOTICE,
  };
}
