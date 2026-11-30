import assert from "node:assert/strict";
import { test } from "node:test";
import {
  dailyReviewScopeKey, dailyReviewTotals, findExistingDailyReview, isReviewScopeAvailable, makeDailyReview,
  proposePlanIds, proposeTradeIds, scopedReviewTrades, unlinkedDayTradeIds,
} from "../daily-review.ts";
import { newPlanningSession, normalizeSessionScope, plansInSessionScope } from "../plans.ts";
import { normalizeTrade } from "../trades.ts";

const day = "2026-10-14";
const actual = "2026-11-29T18:00:00Z";
const practice = { session_date: day, account_id: "campaign", practice_session_id: "pass-one" };
const secondPass = { ...practice, practice_session_id: "pass-two" };
const accounts = [
  { id: "live", environment: "trading" },
  { id: "eval", mode: "eval" },
  { id: "campaign", mode: "replay" },
  { id: "other-campaign", environment: "practice" },
] as const;

function trade(id: string, account_id: string | null, practice_session_id?: string, entry_time = `${day}T15:00:00Z`) {
  return {
    ...normalizeTrade({
      id, account_id, entry_time, symbol: "MES", direction: "LONG", entry_price: 7100,
      exit_time: new Date(Date.parse(entry_time) + 60_000).toISOString(), exit_price: 7101,
    }),
    practice_session_id,
  };
}

const journal = [
  trade("live-trade", "live"), trade("eval-trade", "eval"), trade("first", "campaign", "pass-one"),
  trade("second", "campaign", "pass-two"), trade("legacy-practice", "campaign"),
  trade("wrong-campaign", "other-campaign", "pass-one"), trade("orphan", "removed"),
  trade("unassigned", null), trade("bad-trading-link", "live", "pass-one"),
  trade("wrong-date", "campaign", "pass-one", `${day}T23:00:00Z`),
  { ...trade("sample", "live"), is_sample: true },
];

const plan = (id: string, account_id?: string, practice_session_id?: string) => newPlanningSession({
  id, session_date: day, account_id, practice_session_id, symbol: "MES", name: id, preset: null,
  anchor_time_utc: null, observations: "Preserve this note", watch_playbook_ids: [], levels: [], now: actual,
});

test("whole-day Trading proposals and totals exclude Practice, broken links and unknown accounts", () => {
  // Unassigned trades are legacy Trading and stay in the whole-day review (integrator, matching the "real" view).
  assert.deepEqual(proposeTradeIds(journal, day, null, { accounts }), ["eval-trade", "live-trade", "unassigned"]);
  assert.deepEqual(proposeTradeIds(journal, day, "live", { accounts, includeSamples: true }), ["live-trade", "sample"]);
  assert.deepEqual(proposeTradeIds(journal, day, "removed", { accounts }), []);
  assert.deepEqual(proposeTradeIds(journal, day, null), ["unassigned"]);
  const review = makeDailyReview({ session_date: day, recorded_at: actual, trade_ids: journal.map(({ id }) => id) });
  assert.equal(dailyReviewTotals(review, journal, false, { accounts }).tradeCount, 3);
});

test("Practice trades require an exact date, account and pass", () => {
  assert.deepEqual(scopedReviewTrades(journal, practice, accounts).map(({ id }) => id), ["first"]);
  assert.deepEqual(scopedReviewTrades(journal, secondPass, accounts).map(({ id }) => id), ["second"]);
  assert.deepEqual(scopedReviewTrades(journal, { ...practice, practice_session_id: null }, accounts), []);
  assert.deepEqual(scopedReviewTrades(journal, { ...practice, account_id: null }, accounts), []);
  assert.deepEqual(scopedReviewTrades(journal, { ...practice, practice_session_id: "missing" }, accounts), []);
  assert.equal(isReviewScopeAvailable({ ...practice, account_id: "live" }, accounts), false);
  const first = makeDailyReview({ ...practice, recorded_at: actual, trade_ids: ["second"] });
  assert.equal(dailyReviewTotals(first, journal, false, { accounts }).tradeCount, 0);
  assert.deepEqual(unlinkedDayTradeIds(first, journal, { accounts }), ["first"]);
});

test("review IDs and exact lookup separate same-date passes from one another and from legacy", () => {
  const legacy = makeDailyReview({ session_date: day, account_id: "campaign", recorded_at: actual, lesson: "Old note" });
  const first = makeDailyReview({ ...practice, recorded_at: actual, lesson: "First note" });
  const second = makeDailyReview({ ...secondPass, recorded_at: actual });
  const wholeDay = makeDailyReview({ session_date: day, recorded_at: actual });
  const reviews = [legacy, second, first, wholeDay];
  assert.equal(new Set(reviews.map(({ id }) => id)).size, 4);
  assert.equal(first.recorded_at, actual);
  assert.equal(findExistingDailyReview(reviews, day, "campaign", "pass-one"), first);
  assert.equal(findExistingDailyReview(reviews, day, "campaign", "pass-two"), second);
  assert.equal(findExistingDailyReview(reviews, day, "campaign", "missing"), undefined);
  assert.equal(findExistingDailyReview(reviews, day, "removed"), undefined);
  assert.equal(findExistingDailyReview(reviews, day, "campaign"), legacy);
  assert.equal(findExistingDailyReview(reviews, day, null), wholeDay);
  assert.notEqual(dailyReviewScopeKey(day, null), dailyReviewScopeKey(day, "*"));
  assert.notEqual(dailyReviewScopeKey(day, "a|b", "c"), dailyReviewScopeKey(day, "a", "b|c"));
});

test("plan proposals use the exact pass; unassigned legacy plans belong to the whole-day Trading review", () => {
  const legacy = plan("legacy");
  const first = plan("one", "campaign", "pass-one");
  const other = { ...plan("one-later", "campaign", "pass-one"), created_at: "2026-11-29T19:00:00Z" };
  const plans = [legacy, other, first, plan("two", "campaign", "pass-two"), plan("live", "live"),
    plan("old-practice", "campaign"), { ...first, id: "archived", archived: true }];
  assert.equal(legacy.observations, "Preserve this note");
  assert.equal(first.created_at, actual);
  assert.deepEqual(plansInSessionScope(plans, practice).map(({ id }) => id), ["one-later", "one"]);
  assert.deepEqual(proposePlanIds(plans, day, "campaign", { accounts, practiceSessionId: "pass-one" }), ["one", "one-later"]);
  assert.deepEqual(proposePlanIds(plans, day, "campaign", { accounts, practiceSessionId: "pass-two" }), ["two"]);
  assert.deepEqual(proposePlanIds(plans, day, "campaign", { accounts }), []);
  assert.deepEqual(proposePlanIds(plans, day, null, { accounts }), ["legacy", "live"]);
});

test("safe normalization preserves explicit links and never infers a missing account or pass", () => {
  assert.deepEqual(normalizeSessionScope({ session_date: day }), { session_date: day, account_id: null, practice_session_id: null });
  assert.deepEqual(normalizeSessionScope(practice), practice);
  assert.equal(normalizeSessionScope({ ...practice, account_id: null }), null);
  assert.equal(normalizeSessionScope({ ...practice, practice_session_id: " " }), null);
  assert.equal(normalizeSessionScope({ ...practice, session_date: "2026-02-30" }), null);
  assert.throws(() => makeDailyReview({ ...practice, account_id: null, recorded_at: actual }), /Invalid Practice review scope/);
  assert.throws(() => plan("broken", undefined, "pass-one"), /Invalid planning session scope/);
});
