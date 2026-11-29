import assert from "node:assert/strict";
import { test } from "node:test";
import type { TradingAccount } from "../accounts.ts";
import { pendingReviewCount, reviewQueueCounts } from "../day-counts.ts";
import { demoTrades } from "../fixtures.ts";
import type { PlanningSession } from "../plans.ts";
import { selectReviewQueue, selectReviewQueueIds } from "../review-queue.ts";
import {
  assertSampleIsolation,
  resetSampleTrades,
  sampleLifecycleSummary,
  stripSampleTrades,
} from "../sample-lifecycle.ts";
import { dayStats, groupByDay, runningStats } from "../selectors.ts";
import { buildSessionSummary } from "../session-summary.ts";
import { normalizeTrade } from "../trades.ts";
import type { TradeRecord } from "../trades.ts";

const DAY = "2026-11-16";
const NOW = "2026-11-16T20:00:00.000Z";

const ACCOUNTS: readonly (Pick<TradingAccount, "id" | "mode"> & Partial<Pick<TradingAccount, "r_size_cents">>)[] = [
  { id: "acct-live", mode: "live", r_size_cents: 30000 },
  { id: "acct-replay", mode: "replay", r_size_cents: 30000 },
];

const PLANS: readonly Pick<PlanningSession, "session_date" | "archived">[] = [
  { session_date: DAY, archived: false },
];

function makeTrade(id: string, patch: Partial<TradeRecord> = {}): TradeRecord {
  return normalizeTrade({
    id,
    symbol: "MES",
    direction: "LONG",
    quantity: 2,
    entry_time: `${DAY}T15:00:00.000Z`,
    exit_time: `${DAY}T15:25:00.000Z`,
    entry_price: 6000,
    exit_price: 6010,
    stop_loss_price: 5995,
    initial_stop_price: 5995,
    planned_target_price: 6015,
    account_id: "acct-live",
    playbook_id: "orb-reclaim",
    quick_tags: ["Opening Drive"],
    note: "Clean reclaim above opening range.",
    status: "closed",
    review_status: "new",
    is_sample: false,
    r_size_cents: 30000,
    ...patch,
  });
}

test("sampleLifecycleSummary returns DS-11 named states for all compositions", () => {
  const real1 = makeTrade("real-1");
  const real2 = makeTrade("real-2");
  const sample1 = makeTrade("sample-1", { is_sample: true });

  assert.deepEqual(sampleLifecycleSummary([]), {
    realCount: 0,
    sampleCount: 0,
    hasSamples: false,
    allSamples: false,
    stateLabel: "Empty journal",
  });

  assert.deepEqual(sampleLifecycleSummary(demoTrades), {
    realCount: 0,
    sampleCount: demoTrades.length,
    hasSamples: true,
    allSamples: true,
    stateLabel: `Demo only (${demoTrades.length} sample trades)`,
  });

  assert.equal(sampleLifecycleSummary([sample1]).stateLabel, "Demo only (1 sample trade)");

  assert.deepEqual(sampleLifecycleSummary([real1, real2, ...demoTrades]), {
    realCount: 2,
    sampleCount: demoTrades.length,
    hasSamples: true,
    allSamples: false,
    stateLabel: `2 real · ${demoTrades.length} sample trades`,
  });

  assert.deepEqual(sampleLifecycleSummary([real1, real2]), {
    realCount: 2,
    sampleCount: 0,
    hasSamples: false,
    allSamples: false,
    stateLabel: "Clean (2 real trades, 0 samples)",
  });

  assert.equal(sampleLifecycleSummary([real1]).stateLabel, "Clean (1 real trade, 0 samples)");
});

test("stripSampleTrades removes all sample trades and preserves real trades verbatim", () => {
  const realClosed = makeTrade("real-closed", {
    flagged: true,
    review_status: "tagged",
    note: "Exact note preserved",
  });
  const realOpen = makeTrade("real-open", {
    status: "open",
    exit_time: null,
    exit_price: null,
    review_status: "new",
  });
  const realReplay = makeTrade("real-replay", { account_id: "acct-replay" });
  const mixed = [demoTrades[0], realClosed, demoTrades[1], realOpen, realReplay, demoTrades[2]];

  const stripped = stripSampleTrades(mixed);
  assert.equal(stripped.length, 3);
  assert.strictEqual(stripped[0], realClosed);
  assert.strictEqual(stripped[1], realOpen);
  assert.strictEqual(stripped[2], realReplay);
  assert.deepEqual(stripped, [realClosed, realOpen, realReplay]);
  assert.deepEqual(stripSampleTrades(demoTrades), []);
});

test("resetSampleTrades replaces existing samples with fresh seeds without altering real trades", () => {
  const realA = makeTrade("real-a", { note: "Keep me intact" });
  const realB = makeTrade("real-b", { review_status: "reviewed", note: "Also untouched" });
  const staleSample = makeTrade("stale-sample", { is_sample: true, note: "Old demo" });
  const untaggedSeed = makeTrade("fresh-seed", { is_sample: false, note: "Fresh seed" });
  const collidingSeed = makeTrade("real-a", { is_sample: true, note: "Should not overwrite real" });

  const reset = resetSampleTrades([staleSample, realA, realB], [untaggedSeed, collidingSeed, demoTrades[0]]);
  const realOut = reset.filter((trade) => !trade.is_sample);
  const sampleOut = reset.filter((trade) => trade.is_sample);

  assert.equal(realOut.length, 2);
  assert.strictEqual(realOut[0], realA);
  assert.strictEqual(realOut[1], realB);
  assert.equal(untaggedSeed.is_sample, false, "input seed object must not be mutated");
  assert.deepEqual(
    sampleOut.map((trade) => trade.id),
    ["fresh-seed", demoTrades[0].id],
  );
  assert.ok(sampleOut.every((trade) => trade.is_sample === true));
  assert.equal(sampleOut.some((trade) => trade.id === "stale-sample"), false);
});

test("sample trades remain isolated from review queue, badges, runningStats, dayStats, and session summary", () => {
  const realUnreviewed = makeTrade("real-unreviewed", {
    entry_time: `${DAY}T15:00:00.000Z`,
    exit_time: `${DAY}T15:20:00.000Z`,
    exit_price: 6012,
    review_status: "new",
  });
  const realReviewed = makeTrade("real-reviewed", {
    entry_time: `${DAY}T16:00:00.000Z`,
    exit_time: `${DAY}T16:30:00.000Z`,
    exit_price: 5995,
    review_status: "reviewed",
    playbook_id: "vwap-trend-push",
    quick_tags: ["A+ Patience"],
  });
  const realReplay = makeTrade("real-replay", {
    account_id: "acct-replay",
    review_status: "new",
  });
  const sameDaySample = makeTrade("same-day-sample", {
    is_sample: true,
    entry_time: `${DAY}T15:10:00.000Z`,
    exit_time: `${DAY}T15:40:00.000Z`,
    exit_price: 6050,
    review_status: "new",
    flagged: true,
    account_id: "acct-live",
  });
  const realOnly = [realUnreviewed, realReviewed, realReplay];
  const mixed = [...realOnly, sameDaySample, ...demoTrades];

  assert.deepEqual(
    selectReviewQueue(mixed, { accounts: ACCOUNTS }).map((t) => t.id),
    selectReviewQueue(realOnly, { accounts: ACCOUNTS }).map((t) => t.id),
  );
  assert.deepEqual(
    selectReviewQueueIds(mixed, { accounts: ACCOUNTS }),
    selectReviewQueueIds(realOnly, { accounts: ACCOUNTS }),
  );
  assert.equal(pendingReviewCount(mixed), pendingReviewCount(realOnly));
  assert.deepEqual(reviewQueueCounts(mixed), reviewQueueCounts(realOnly));

  const mixedStats = runningStats(mixed, NOW, { accounts: ACCOUNTS });
  const realStats = runningStats(realOnly, NOW, { accounts: ACCOUNTS });
  assert.equal(mixedStats.excludedSampleCount, demoTrades.length + 1);
  assert.equal(realStats.excludedSampleCount, 0);
  assert.deepEqual(mixedStats.overall, realStats.overall);
  assert.deepEqual(mixedStats.last20, realStats.last20);
  assert.deepEqual(mixedStats.thisWeek, realStats.thisWeek);
  assert.deepEqual(mixedStats.thisMonth, realStats.thisMonth);
  assert.deepEqual(mixedStats.byPlaybook, realStats.byPlaybook);
  assert.deepEqual(mixedStats.byTag, realStats.byTag);

  assert.deepEqual(dayStats(stripSampleTrades(mixed), { accounts: ACCOUNTS }), dayStats(realOnly, { accounts: ACCOUNTS }));
  const mixedDayGroup = groupByDay(mixed, { accounts: ACCOUNTS }).find((g) => g.date === DAY);
  const realDayGroup = groupByDay(realOnly, { accounts: ACCOUNTS }).find((g) => g.date === DAY);
  assert.ok(mixedDayGroup && realDayGroup);
  assert.equal(mixedDayGroup.sampleOnly, false);
  assert.deepEqual(mixedDayGroup.stats, realDayGroup.stats);

  const mixedSummary = buildSessionSummary({ sessionDate: DAY, plans: PLANS, trades: mixed, accounts: ACCOUNTS });
  const realSummary = buildSessionSummary({ sessionDate: DAY, plans: PLANS, trades: realOnly, accounts: ACCOUNTS });
  assert.deepEqual(mixedSummary.counts, { real: 2, replay: 1 });
  assert.deepEqual(mixedSummary.counts, realSummary.counts);

  const report = assertSampleIsolation(mixed, { now: NOW, sessionDate: DAY, accounts: ACCOUNTS, plans: PLANS });
  assert.deepEqual(report, {
    isolated: true,
    realCount: 3,
    sampleCount: demoTrades.length + 1,
    reviewQueueCount: 1,
    badgeUnreviewedCount: 2,
    runningTradeCount: 2,
    sessionRealCount: 2,
  });
});
