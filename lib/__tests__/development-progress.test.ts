import assert from "node:assert/strict";
import { test } from "node:test";
import { makeAccount } from "../accounts.ts";
import {
  chicagoDate, currentMonthId, currentWeekId, goalCompletion, goalProgress, monthRange, shiftMonthId, shiftWeekId,
  tradeActualDay, weekEvidence, weekIdOf, weekRange, weeksOfMonth, type ProgressData,
} from "../development-progress.ts";
import type { GoalTarget } from "../goals.ts";

const base = { name: "A", starting_balance_cents: 5_000_000, now: "2026-11-01T00:00:00.000Z" };
const live = makeAccount({ ...base, id: "live", mode: "eval" });
const prac = makeAccount({ ...base, id: "prac", environment: "practice" });
const legacyReplay = makeAccount({ ...base, id: "replay", mode: "replay" });
const prac2 = makeAccount({ ...base, id: "prac2", environment: "practice" });

const trade = (id: string, account_id: string | null, entry_time: string, extra: Record<string, unknown> = {}) =>
  ({ id, account_id, entry_time, playbook_id: null, ...extra }) as never;
const pass = (id: string, started_at: string, trade_ids: string[] = []) =>
  ({ id, account_id: "prac", started_at, updated_at: started_at, status: "active", trade_ids }) as never;
const review = (id: string, session_date: string, recorded_at: string, status = "done", account_id: string | null = null) =>
  ({ id, session_date, recorded_at, status, account_id }) as never;
const drill = (id: string, answered_at: string) => ({ id, answered_at }) as never;

const data = (patch: Partial<ProgressData> = {}): ProgressData => ({ trades: [], accounts: [live, prac, legacyReplay, prac2], reviews: [], drills: [], passes: [], ...patch });
const month = (targets: GoalTarget[]) => ({ horizon: "month" as const, period: "2026-12", targets });
const week = (targets: GoalTarget[]) => ({ horizon: "week" as const, period: "2026-W49", targets });

test("month and week ranges, including ISO weeks across a year boundary", () => {
  assert.deepEqual(monthRange("2026-02"), { start: "2026-02-01", end: "2026-02-28" });
  assert.deepEqual(monthRange("2028-02"), { start: "2028-02-01", end: "2028-02-29" });
  assert.equal(monthRange("2026-13"), null);
  assert.deepEqual(weekRange("2026-W49"), { start: "2026-11-30", end: "2026-12-06" });
  assert.deepEqual(weekRange("2026-W01"), { start: "2025-12-29", end: "2026-01-04" });
  assert.deepEqual(weekRange("2020-W53"), { start: "2020-12-28", end: "2021-01-03" });
  assert.equal(weekRange("2021-W53"), null);
  assert.equal(weekIdOf("2021-01-03"), "2020-W53");
  assert.equal(weekIdOf("2025-12-29"), "2026-W01");
  assert.equal(weekIdOf("2027-01-01"), "2026-W53");
  assert.equal(shiftWeekId("2026-W01", -1), "2025-W52");
  assert.equal(shiftWeekId("2020-W53", 1), "2021-W01");
  assert.equal(shiftMonthId("2026-01", -1), "2025-12");
  assert.deepEqual(weeksOfMonth("2026-12"), ["2026-W49", "2026-W50", "2026-W51", "2026-W52", "2026-W53"]);
});

test("current periods use Chicago time, not UTC", () => {
  assert.equal(chicagoDate("2026-12-01T05:30:00Z"), "2026-11-30");
  assert.equal(currentMonthId("2026-12-01T05:30:00Z"), "2026-11");
  assert.equal(currentWeekId("2026-12-07T04:00:00Z"), "2026-W49"); // Sunday evening in Chicago
  assert.equal(currentWeekId("2026-12-07T07:00:00Z"), "2026-W50");
});

test("practice_reps counts only trades on an existing, unarchived pass of a Practice account, by actual time", () => {
  const trades = [
    trade("a", "prac", "2020-01-02T15:00:00Z", { practice_session_id: "p1" }), // replayed old day, worked in December
    trade("b", "replay", "2026-12-03T15:00:00Z"), // Practice account but no pass: does not count
    trade("c", "live", "2026-12-03T15:00:00Z", { practice_session_id: "p1" }), // Trading account never counts
    trade("d", "prac", "2026-11-30T15:00:00Z", { practice_session_id: "p2" }), // worked in November
    trade("e", "prac2", "2026-12-04T15:00:00Z", { practice_session_id: "p5" }), // linked to an archived pass
    trade("f", "prac2", "2026-12-04T15:00:00Z", { practice_session_id: "ghost" }), // pass does not exist
    trade("g", "prac2", "2020-01-01T00:00:00Z"), // linked only by the pass's trade_ids
  ];
  const archived = { ...(pass("p5", "2026-12-02T16:00:00Z") as object), status: "archived" } as never;
  const passes = [pass("p1", "2026-12-02T16:00:00Z"), pass("p2", "2026-11-20T16:00:00Z"), archived, pass("p3", "2026-12-05T18:00:00Z", ["g"])];
  const [all] = goalProgress(month([{ kind: "practice_reps", target: 4 }]), data({ trades, passes }));
  assert.equal(all.count, 2);
  assert.equal(all.fraction, 0.5);
  assert.equal(all.met, false);
  const [one] = goalProgress(month([{ kind: "practice_reps", target: 1, account_id: "prac2" }]), data({ trades, passes }));
  assert.deepEqual([one.count, one.met], [1, true]);
  assert.equal(tradeActualDay(trades[0], passes), "2026-12-02");
  assert.equal(tradeActualDay(trades[1], passes), "2026-12-03");
  assert.equal(tradeActualDay(trades[6], passes), "2026-12-05");
});

test("period edges follow Chicago days", () => {
  const trades = [trade("a", "prac", "x", { practice_session_id: "e1" }), trade("b", "prac", "x", { practice_session_id: "e2" })];
  const passes = [pass("e1", "2026-12-01T05:59:00Z"), pass("e2", "2026-12-01T06:01:00Z")];
  const [progress] = goalProgress(month([{ kind: "practice_reps", target: 5 }]), data({ trades, passes }));
  assert.equal(progress.count, 1); // the first is still 30 Nov in Chicago
});

test("reviewed_sessions counts done reviews recorded in the period", () => {
  const reviews = [
    review("r1", "2026-12-01", "2026-12-01T23:00:00Z"), review("r2", "2026-12-02", "2026-12-02T23:00:00Z", "draft"),
    review("r3", "2026-11-25", "2026-11-26T23:00:00Z"), review("r4", "2026-12-03", "2026-12-04T01:00:00Z", "done", "live"),
  ];
  assert.equal(goalProgress(month([{ kind: "reviewed_sessions", target: 2 }]), data({ reviews }))[0].count, 2);
  assert.equal(goalProgress(month([{ kind: "reviewed_sessions", target: 1, account_id: "live" }]), data({ reviews }))[0].count, 1);
  assert.equal(goalProgress(week([{ kind: "reviewed_sessions", target: 1 }]), data({ reviews }))[0].count, 2);
});

test("drills and playbook_trades", () => {
  const drills = [drill("d1", "2026-12-02T15:00:00Z"), drill("d2", "2026-12-03T15:00:00Z"), drill("d3", "2026-10-03T15:00:00Z")];
  assert.equal(goalProgress(month([{ kind: "drills", target: 2 }]), data({ drills }))[0].met, true);
  const trades = [
    trade("a", "live", "2026-12-02T15:00:00Z", { playbook_id: "pb" }), trade("b", "live", "2026-12-02T16:00:00Z", { playbook_id: "other" }),
    trade("c", "prac", "2026-12-02T16:00:00Z", { playbook_id: "pb" }), trade("d", "live", "2026-11-02T16:00:00Z", { playbook_id: "pb" }),
  ];
  assert.equal(goalProgress(month([{ kind: "playbook_trades", target: 5, playbook_id: "pb" }]), data({ trades }))[0].count, 1); // Trading only
  assert.equal(goalProgress(month([{ kind: "playbook_trades", target: 5, playbook_id: "pb" }]), data({ trades }))[0].practice_count, 1); // Practice kept apart
  assert.equal(goalProgress(month([{ kind: "playbook_trades", target: 5, playbook_id: "pb", account_id: "prac" }]), data({ trades }))[0].practice_count, undefined);
  assert.equal(goalProgress(month([{ kind: "playbook_trades", target: 5, playbook_id: "pb", account_id: "prac" }]), data({ trades }))[0].count, 1);
  assert.equal(goalProgress(month([{ kind: "playbook_trades", target: 5, playbook_id: "pb", account_id: "live" }]), data({ trades }))[0].count, 1);
  assert.equal(goalProgress(month([{ kind: "playbook_trades", target: 5 }]), data({ trades }))[0].count, 0);
});

test("custom targets are manual and goal completion ignores them", () => {
  const progress = goalProgress(month([{ kind: "custom", target: 1, label: "Journal daily" }, { kind: "drills", target: 1 }]),
    data({ drills: [drill("d1", "2026-12-02T15:00:00Z")] }));
  assert.deepEqual([progress[0].manual, progress[0].count, progress[0].label, progress[0].fraction], [true, null, "Journal daily", 0]);
  assert.equal(goalCompletion(progress), 1);
  assert.equal(goalCompletion(progress.slice(0, 1)), null);
  assert.equal(goalProgress({ horizon: "month", period: "bad", targets: [{ kind: "drills", target: 1 }] }, data())[0].count, null);
});

test("weekEvidence groups each record under one day and splits Trading from Practice", () => {
  const trades = [
    trade("t1", "live", "2026-12-01T15:00:00Z"), trade("t2", null, "2026-12-01T16:00:00Z"),
    trade("p1", "prac", "2019-03-01T15:00:00Z", { practice_session_id: "ps" }), trade("late", "live", "2026-12-07T15:00:00Z"),
  ];
  const evidence = weekEvidence("2026-W49", {
    ...data({ trades, passes: [pass("ps", "2026-12-03T16:00:00Z", ["p1"])], reviews: [review("r", "2026-12-01", "2026-12-01T23:00:00Z")] }),
    plans: [{ id: "pl", session_date: "2026-12-02" }, { id: "gone", session_date: "2026-12-02", archived: true }] as never,
    journal: [{ id: "j", recorded_at: "2026-12-03T20:00:00Z" }, { id: "old", recorded_at: "2026-12-03T20:00:00Z", archived: true }] as never,
  });
  assert.equal(evidence.length, 7);
  const day = (date: string) => evidence.find((entry) => entry.date === date)!;
  assert.deepEqual(day("2026-12-01").tradingTrades.map((t) => t.id), ["t1", "t2"]);
  assert.deepEqual(day("2026-12-01").reviews.map((r) => r.id), ["r"]);
  assert.deepEqual(day("2026-12-02").plans.map((p) => p.id), ["pl"]);
  assert.deepEqual(day("2026-12-03").practiceTrades.map((t) => t.id), ["p1"]);
  assert.deepEqual(day("2026-12-03").passes.map((p) => p.id), ["ps"]);
  assert.equal(day("2026-12-03").market_dates.p1, "2019-03-01"); // market date stays available for display
  assert.deepEqual(day("2026-12-03").journal.map((j) => j.id), ["j"]);
  assert.equal(evidence.flatMap((entry) => entry.tradingTrades).length, 2); // "late" belongs to Mon 7 Dec, outside the week
  assert.equal(day("2026-12-06").tradingTrades.length, 0);
  assert.deepEqual(weekEvidence("nope", { ...data(), plans: [] }), []);
});

test("goal builders create valid goals, keep updates monotonic and prefill next week", async () => {
  const { changeGoal, draftOf, goalsFor, isValidGoal, newGoal, nextWeekDraft } = await import("../development-goals.ts");
  const goal = newGoal("week", "2026-W52", { title: "  Wait for the sweep ", description: "", targets: [{ kind: "drills", target: 5 }], links: [{ type: "playbooks", id: "pb" }] }, "m1", "2026-12-21T12:00:00.000Z");
  assert.deepEqual(isValidGoal(goal), { ok: true });
  assert.equal(goal.title, "Wait for the sweep");
  assert.equal("description" in goal, false);
  const done = changeGoal(goal, { status: "done", description: "x" }, "2026-12-20T00:00:00.000Z");
  assert.equal(done.updated_at, goal.created_at);
  assert.equal(done.description, "x");
  assert.deepEqual(draftOf(done).targets, goal.targets);
  assert.equal(goalsFor([goal, { ...goal, id: "b", archived: true }], "week", "2026-W52").length, 1);
  const next = nextWeekDraft(goal, "Size down");
  assert.equal(next.period, "2026-W53");
  assert.equal(next.parentGoalId, "m1");
  assert.equal(next.draft.title, "Size down");
  assert.deepEqual(next.draft.links, goal.links);
});
