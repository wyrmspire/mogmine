// Pure lifecycle and isolation helpers for sample/demo trades (RM-F4, DS-11).
// No DOM, no storage, no React. Sample trades never pollute real stats, queues, badges, or session summaries.
import type { TradingAccount } from "./accounts.ts";
import type { DailyReview } from "./daily-review.ts";
import { pendingReviewCount, reviewQueueCounts } from "./day-counts.ts";
import type { PlanningSession } from "./plans.ts";
import type { Prefs } from "./prefs-sanitize.ts";
import { selectReviewQueueIds } from "./review-queue.ts";
import { dayStats, groupByDay, runningStats } from "./selectors.ts";
import { sessionDate as toSessionDate } from "./session.ts";
import { buildSessionSummary } from "./session-summary.ts";
import type { TradeRecord } from "./trades.ts";

export interface SampleLifecycleSummary {
  realCount: number;
  sampleCount: number;
  hasSamples: boolean;
  allSamples: boolean;
  stateLabel: string;
}

export interface SampleIsolationOptions {
  now?: number | string;
  sessionDate?: string;
  accounts?: readonly (Pick<TradingAccount, "id" | "mode"> & Partial<Pick<TradingAccount, "r_size_cents">>)[];
  plans?: readonly Pick<PlanningSession, "session_date" | "archived">[];
  review?: Pick<DailyReview, "session_date" | "status"> | null;
  prefs?: Partial<Pick<Prefs, "riskBudgetUsd">> | null;
}

export interface SampleIsolationReport {
  isolated: true;
  realCount: number;
  sampleCount: number;
  reviewQueueCount: number;
  badgeUnreviewedCount: number;
  runningTradeCount: number;
  sessionRealCount: number;
}

function plural(count: number, noun: string): string {
  return count === 1 ? noun : `${noun}s`;
}

/** Named DS-11 lifecycle label from counts so UI and selectors never drift. */
export function formatSampleStateLabel(realCount: number, sampleCount: number): string {
  const real = Math.max(0, Math.floor(realCount));
  const sample = Math.max(0, Math.floor(sampleCount));
  if (real === 0 && sample === 0) return "Empty journal";
  if (real === 0) return `Demo only (${sample} sample ${plural(sample, "trade")})`;
  if (sample === 0) return `Clean (${real} real ${plural(real, "trade")}, 0 samples)`;
  return `${real} real · ${sample} sample ${plural(sample, "trade")}`;
}

/** Summarize real vs. sample composition of a trade list. */
export function sampleLifecycleSummary(trades: readonly TradeRecord[]): SampleLifecycleSummary {
  let sampleCount = 0;
  for (const trade of trades) {
    if (trade.is_sample) sampleCount += 1;
  }
  const realCount = trades.length - sampleCount;
  return {
    realCount,
    sampleCount,
    hasSamples: sampleCount > 0,
    allSamples: sampleCount > 0 && realCount === 0,
    stateLabel: formatSampleStateLabel(realCount, sampleCount),
  };
}

/** Remove every sample trade while preserving all real trades verbatim. */
export function stripSampleTrades(trades: readonly TradeRecord[]): TradeRecord[] {
  return trades.filter((trade) => !trade.is_sample);
}

/**
 * Remove existing sample trades and attach fresh `seedSamples` tagged `is_sample: true`,
 * leaving every real trade untouched in its original order.
 */
export function resetSampleTrades(
  trades: readonly TradeRecord[],
  seedSamples: readonly TradeRecord[],
): TradeRecord[] {
  const real = stripSampleTrades(trades);
  const seen = new Set(real.map((trade) => trade.id));
  const samples: TradeRecord[] = [];
  for (const sample of seedSamples) {
    if (seen.has(sample.id)) continue;
    seen.add(sample.id);
    samples.push(sample.is_sample === true ? sample : { ...sample, is_sample: true });
  }
  return [...real, ...samples];
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Verify that sample trades in `trades` are completely isolated from real review queues,
 * badges, live runningStats, real-scope dayStats, and buildSessionSummary real counts.
 */
export function assertSampleIsolation(
  trades: readonly TradeRecord[],
  options: SampleIsolationOptions = {},
): SampleIsolationReport {
  const { realCount, sampleCount } = sampleLifecycleSummary(trades);
  const realTrades = stripSampleTrades(trades);
  if (realTrades.length !== realCount || realTrades.some((trade) => trade.is_sample)) {
    throw new Error("Sample isolation violation: stripSampleTrades leaked a sample trade.");
  }

  const accounts = options.accounts ?? [];
  const now = options.now ?? Date.now();
  const sessionDate = options.sessionDate ?? toSessionDate(now);
  const plans = options.plans ?? [];

  const mixedQueueIds = selectReviewQueueIds(trades, { accounts });
  const realQueueIds = selectReviewQueueIds(realTrades, { accounts });
  if (!sameJson(mixedQueueIds, realQueueIds)) {
    throw new Error("Sample isolation violation: sample trades altered selectReviewQueue.");
  }

  const mixedBadges = reviewQueueCounts(trades);
  const realBadges = reviewQueueCounts(realTrades);
  if (
    pendingReviewCount(trades) !== pendingReviewCount(realTrades) ||
    !sameJson(mixedBadges, realBadges)
  ) {
    throw new Error("Sample isolation violation: sample trades altered review badge counts.");
  }

  const statsOpts = { accounts, prefs: options.prefs };
  const mixedRunning = runningStats(trades, now, statsOpts);
  const realRunning = runningStats(realTrades, now, statsOpts);
  const runningComparable = (stats: ReturnType<typeof runningStats>) => ({
    overall: stats.overall,
    last20: stats.last20,
    thisWeek: stats.thisWeek,
    thisMonth: stats.thisMonth,
    byPlaybook: stats.byPlaybook,
    byTag: stats.byTag,
    excludedOpenCount: stats.excludedOpenCount,
    undatedCount: stats.undatedCount,
  });
  if (!sameJson(runningComparable(mixedRunning), runningComparable(realRunning))) {
    throw new Error("Sample isolation violation: sample trades altered runningStats.");
  }

  const rSizeOpts = { accounts, prefs: options.prefs };
  const mixedDayStats = dayStats(stripSampleTrades(trades), rSizeOpts);
  const realDayStats = dayStats(realTrades, rSizeOpts);
  if (!sameJson(mixedDayStats, realDayStats)) {
    throw new Error("Sample isolation violation: real-scope dayStats disagreed.");
  }

  const realGroupsByDate = new Map(groupByDay(realTrades, rSizeOpts).map((group) => [group.date, group]));
  for (const group of groupByDay(trades, rSizeOpts)) {
    if (group.sampleOnly) continue;
    const expected = realGroupsByDate.get(group.date);
    if (!expected || !sameJson(group.stats, expected.stats)) {
      throw new Error(`Sample isolation violation: groupByDay stats drifted on ${group.date}.`);
    }
  }

  const mixedSummary = buildSessionSummary({
    sessionDate,
    plans,
    trades,
    accounts,
    review: options.review,
  });
  const realSummary = buildSessionSummary({
    sessionDate,
    plans,
    trades: realTrades,
    accounts,
    review: options.review,
  });
  if (!sameJson(mixedSummary.counts, realSummary.counts)) {
    throw new Error("Sample isolation violation: sample trades altered buildSessionSummary counts.");
  }

  return {
    isolated: true,
    realCount,
    sampleCount,
    reviewQueueCount: realQueueIds.length,
    badgeUnreviewedCount: realBadges.unreviewed,
    runningTradeCount: realRunning.overall.tradeCount,
    sessionRealCount: realSummary.counts.real,
  };
}
