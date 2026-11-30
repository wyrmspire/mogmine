import assert from "node:assert/strict";
import test from "node:test";
import { buildDayCardData, renderDayCardCanvas } from "../day-card.ts";
import { buildDaySheetModel, renderDaySheetCanvas } from "../day-sheet.ts";
import { isPreOpenWarmupWindow, missesDeck, playbookDeck, takeVsPass, warmupDeck } from "../drills.ts";
import type { DrillRecord } from "../drills.ts";
import { DEFAULT_MOOD_REGISTRY, moodOutcomeStats, moodPath, similarTrades, suggestMoodFromText, userMoodRecord } from "../mood.ts";
import { filterByAccountScope, runningStats } from "../selectors.ts";
import { computeScopedRunningStats } from "../split-stats.ts";
import type { AccountScopeOptions } from "../split-stats.ts";
import { normalizeTrade } from "../trades.ts";
import type { TradeRecord } from "../trades.ts";

const date = "2026-11-16";
const now = Date.parse("2026-11-27T18:00:00Z");
const accounts = [
  { id: "live", mode: "live", r_size_cents: 25000 },
  { id: "eval", mode: "eval", r_size_cents: 30000 },
  { id: "replay", mode: "replay", r_size_cents: 50000, archived: true },
  { id: "campaign", environment: "practice", purpose: "practice", simulated_rules_kind: "eval", r_size_cents: 10000 },
] as const;

function trade(id: string, account_id: string | null, points: number, overrides: Partial<TradeRecord> = {}) {
  return normalizeTrade({
    id, account_id, symbol: "MES", direction: "LONG", quantity: 1,
    entry_time: `${date}T15:00:00Z`, exit_time: `${date}T15:10:00Z`,
    entry_price: 7000, exit_price: 7000 + points, initial_stop_price: 6995,
    playbook_id: "orb-reclaim", quick_tags: ["Level Sweep"],
    checklist_state: [{ id: "stop", label: "Stop", checked: true }],
    ...overrides,
  });
}

const live = trade("live-winner", "live", 50);
const evaluation = trade("eval-loser", "eval", -30);
const legacy = trade("legacy-unassigned", null, 15);
const replay = trade("replay-winner", "replay", 100);
const practice = trade("practice-loser", "campaign", -40, {
  checklist_state: [{ id: "stop", label: "Stop", checked: false }],
});
const orphan = trade("orphan", "vanished", 1000);
const unpriced = trade("eval-unpriced", "eval", 20, { symbol: "UNKNOWN" });
const sample = trade("sample", "campaign", 1000, { is_sample: true });
const trading = [live, evaluation, legacy];
const practiceTrades = [replay, practice];
const journal = [live, replay, evaluation, practice, legacy, orphan];
const all = { accounts, view: "all" } as const;
const drillOptions = { accounts, view: ["live", "campaign"] } as const;
const ids = (trades: readonly TradeRecord[]) => trades.map(({ id }) => id);
const hasBars = () => true;
const stats = (trades: readonly TradeRecord[], view: AccountScopeOptions["view"] = "real") =>
  computeScopedRunningStats(trades, accounts, view, { now });

function answer(trade: TradeRecord, choice: DrillRecord["answer"]): DrillRecord {
  return { id: trade.id, user_id: "owner", trade_id: trade.id, kind: "take_it", answer: choice, answered_at: "2026-11-17T15:00:00Z", hidden: [] };
}

const registry = DEFAULT_MOOD_REGISTRY;
const moods = journal.map(({ id }) => userMoodRecord(
  { id, trade_id: id, now: `${date}T15:05:00Z`, captured_at: `${date}T15:05:00Z` },
  registry, { calm: 0.9, hope: 0.3, fear: 0.2 },
));

test("default Trading includes live, eval and genuinely unassigned legacy trades", () => {
  assert.deepEqual(ids(filterByAccountScope(journal, accounts, "real")), ids(trading));
  assert.deepEqual(ids(filterByAccountScope(journal, accounts, "replay")), ids(practiceTrades));
  assert.deepEqual(stats(journal), stats(trading));
  assert.deepEqual(runningStats(journal, now, { accounts }), stats(trading).trading);
  assert.equal(stats(journal).trading?.overall.grossPnl, 175);
  assert.equal(stats(journal).practice, null);
});

test("Practice uses legacy replay and explicit environment even with evaluation rules", () => {
  const result = stats(journal, "practice");
  assert.equal(result.mode, "practice");
  assert.equal(result.trading, null);
  assert.equal(result.practice?.overall.tradeCount, 2);
  assert.equal(result.practice?.overall.grossPnl, 300);
  assert.equal(result.practice?.overall.totalR, -1);
  assert.equal(stats(journal, ["replay"]).practice?.overall.tradeCount, 1);
});

test("all and explicitly mixed selections keep independent windows, totals and denominators", () => {
  const result = stats([...journal, unpriced, sample], "all");
  assert.equal(result.mode, "split");
  assert.equal(result.trading?.overall.tradeCount, 4);
  assert.equal(result.trading?.overall.pricedCount, 3);
  assert.equal(result.trading?.overall.withR, 3);
  assert.equal(result.trading?.overall.wins, 2);
  assert.equal(result.practice?.overall.tradeCount, 2);
  assert.equal(result.practice?.overall.pricedCount, 2);
  assert.equal(result.practice?.overall.wins, 1);
  assert.equal(result.practice?.overall.ruleAdherence?.followed, 1);
  assert.equal(result.practice?.overall.ruleAdherence?.total, 2);
  assert.equal(result.practice?.excludedSampleCount, 1);
  assert.equal(result.trading?.last20.tradeCount, 4);
  assert.equal(result.practice?.thisMonth.tradeCount, 2);
  assert.equal(result.practice?.byTag[0]?.tradeCount, 2);
  const subset = stats(journal, ["live", "campaign"]);
  assert.equal(subset.mode, "split");
  assert.equal(subset.trading?.overall.grossPnl, 250);
  assert.equal(subset.practice?.overall.grossPnl, -200);
});

test("mood and similar trades inherit account scope from their trade", () => {
  const mixed = moodOutcomeStats(journal, moods, registry, { ...all, phase: "pre_exit" });
  assert.equal(mixed.used, 0);
  assert.equal(mixed.byEnvironment?.trading.used, 3);
  assert.equal(mixed.byEnvironment?.practice.used, 2);
  assert.equal(mixed.byEnvironment?.practice.winners.n, 1);
  assert.equal(moodOutcomeStats(journal, moods, registry, { rSize: { accounts } }).used, 3);
  const related = similarTrades(replay, journal, moods, registry, all);
  assert.deepEqual(related.matches, []);
  assert.deepEqual(related.byEnvironment?.trading.matches, []);
  assert.deepEqual(related.byEnvironment?.practice.matches.map(({ trade }) => trade.id), [practice.id]);
  assert.equal(similarTrades(replay, journal, moods, registry, { accounts }).summary.n, 0);
});

test("warm-up, playbook and misses decks plus drill scores use their own bands", () => {
  const records = [answer(live, "pass"), answer(replay, "pass"), answer(practice, "take")];
  const warmup = warmupDeck(journal, now, hasBars, 42, 5, { accounts });
  assert.deepEqual(new Set(warmup.trade_ids), new Set(ids(trading)));
  const window = isPreOpenWarmupWindow(journal, Date.parse("2026-11-27T12:00:00Z"), all);
  assert.equal(window.eligibleCount, 0);
  assert.deepEqual(window.byEnvironment?.practice, { show: true, eligibleCount: 2 });
  const playbook = playbookDeck(journal, "orb-reclaim", now, hasBars, drillOptions);
  assert.deepEqual(playbook.trade_ids, []);
  assert.deepEqual(playbook.byEnvironment?.trading.trade_ids, [live.id]);
  assert.deepEqual(playbook.byEnvironment?.practice.trade_ids, [practice.id]);
  assert.deepEqual(missesDeck(journal, records, now, hasBars, { accounts }).trade_ids, [live.id]);
  const misses = missesDeck(journal, records, now, hasBars, all);
  assert.deepEqual(misses.byEnvironment?.practice.trade_ids, [replay.id, practice.id]);
  const score = takeVsPass(records, journal, all);
  assert.equal(score.pass.n, 0);
  assert.deepEqual(score.byEnvironment?.trading.pass, { n: 1, avgR: 1 });
  assert.deepEqual(score.byEnvironment?.practice.take, { n: 1, avgR: -2 });
});

test("day card headline and day sheet cards stay scoped and preserve Shield", () => {
  const defaultSummary = buildDayCardData(date, journal, false, { accounts });
  assert.equal(defaultSummary.tradeCount, 3);
  assert.equal(defaultSummary.netMoney, 175);
  const selected = buildDaySheetModel(date, journal, "portrait", false, { accounts, prefs: { accountView: "practice" } });
  assert.deepEqual(selected.cards.map(({ tradeId }) => tradeId), ids(practiceTrades));
  assert.equal(selected.summary.netMoney, 300);
  const sheet = buildDaySheetModel(date, [...journal, sample], "landscape", true, all);
  assert.equal(sheet.summary.netR, null);
  assert.equal(sheet.summary.byEnvironment?.trading.netR, 0.75);
  assert.equal(sheet.summary.byEnvironment?.practice.netR, -1);
  assert.equal(sheet.summary.byEnvironment?.practice.scoredTradeCount, 2);
  assert.deepEqual(sheet.cards.map(({ tradeId }) => tradeId), ids([...trading, ...practiceTrades]));
  assert.ok(sheet.cards[3].copy.header.startsWith("Practice · "));
  assert.doesNotMatch(JSON.stringify(sheet), /\$/);
  const texts: string[] = [];
  const ctx = new Proxy({}, {
    get(_target, prop) {
      if (prop === "createLinearGradient") return () => ({ addColorStop() {} });
      if (prop === "measureText") return (text: string) => ({ width: text.length * 8 });
      if (prop === "fillText") return (text: string) => texts.push(text);
      return () => {};
    },
  }) as CanvasRenderingContext2D;
  renderDayCardCanvas(ctx, sheet.summary);
  assert.ok(texts.includes("Trading") && texts.includes("Practice"));
  texts.length = 0;
  renderDaySheetCanvas(ctx, sheet, {});
  assert.ok(texts.some((text) => text.startsWith("Trading · +0.8R (3 scored)")));
  assert.ok(texts.some((text) => text.startsWith("Practice · −1.0R (2 scored)")));
  assert.doesNotMatch(texts.join(" "), /\$|n = 0/);
});

test("empty, vanished and mismatched views never broaden to another environment", () => {
  for (const view of [[], ["vanished"]] as const) {
    assert.equal(stats(journal, view).trading?.overall.tradeCount, 0);
    assert.equal(moodOutcomeStats(journal, moods, registry, { accounts, view }).used, 0);
    assert.deepEqual(playbookDeck(journal, "orb-reclaim", now, hasBars, { accounts, view }).trade_ids, []);
    assert.equal(buildDayCardData(date, journal, true, { accounts, view }).tradeCount, 0);
    assert.deepEqual(buildDaySheetModel(date, journal, "portrait", true, { accounts, view }).cards, []);
  }
  assert.equal(computeScopedRunningStats(practiceTrades, accounts.slice(2), "real", { now }).trading?.overall.tradeCount, 0);
  assert.equal(computeScopedRunningStats(trading, accounts.slice(0, 2), "practice", { now }).practice?.overall.tradeCount, 0);
  assert.equal(buildDayCardData(date, journal, true, { view: ["live"] }).tradeCount, 0);
});

test("already-scoped callers and moved Mood Shape exports keep working", () => {
  assert.equal(buildDayCardData(date, [live]).tradeCount, 1);
  assert.deepEqual(warmupDeck([live], now, hasBars, 42).trade_ids, [live.id]);
  assert.ok(moodPath([0.2, 0.4, 0.6], { size: 100 })?.fill.startsWith("M"));
  assert.equal(suggestMoodFromText("I was calm.", registry, { trade_id: live.id, now: `${date}T15:05:00Z` }).scores.calm, 0.8);
});
