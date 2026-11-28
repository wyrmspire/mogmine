import test from "node:test";
import assert from "node:assert/strict";
import { makeAccount } from "../accounts.ts";
import { evaluateAccountGuardrails } from "../account-guardrails.ts";
import { CHALLENGE_CALC_VERSION, evaluateChallenge } from "../challenges.ts";
import type { ChallengeDefinition } from "../challenges.ts";
import { makeDailyReview } from "../daily-review.ts";
import { newPlanningSession } from "../plans.ts";
import type { TradeRecord } from "../trades.ts";

function makeTrade(overrides: Partial<TradeRecord> = {}): TradeRecord {
  return {
    id: "trade-" + Math.random().toString(36).slice(2, 8),
    user_id: "test-user",
    account_id: "acct-eval",
    symbol: "MES",
    yahoo_ticker: "MES=F",
    direction: "LONG",
    trade_style: "scalp",
    status: "closed",
    entry_time: "2026-11-17T14:30:00Z",
    exit_time: "2026-11-17T14:45:00Z",
    entry_price: 6000,
    exit_price: 6010,
    stop_loss_price: 5990,
    initial_stop_price: 5990,
    initial_stop_set_at: "2026-11-17T14:30:00Z",
    planned_target_price: 6020,
    key_level_price: null,
    quantity: 1,
    note: "",
    review_status: "reviewed",
    playbook_id: "pb-trend",
    quick_tags: [],
    checklist_state: [{ id: "r1", label: "Rule 1", checked: true }],
    pre_trade_thesis: "",
    management_notes: "",
    post_exit_notes: "",
    flagged: false,
    take_again: null,
    take_again_at: null,
    is_sample: false,
    sparkline: [],
    ...overrides,
  };
}

function makePlan(sessionDate: string, overrides: Partial<ReturnType<typeof newPlanningSession>> = {}) {
  return {
    ...newPlanningSession({
      id: `plan-${sessionDate}`,
      session_date: sessionDate,
      name: "Pre-market",
      preset: "pre_market",
      anchor_time_utc: `${sessionDate}T14:30:00Z`,
      observations: "Waiting for level",
      bias: "neutral",
      watch_playbook_ids: ["pb-trend"],
      levels: [],
      symbol: "MES",
      now: `${sessionDate}T13:30:00Z`,
    }),
    ...overrides,
  };
}

test("RM-H2: planned and reviewed no-trade session advances Clean Run", () => {
  const def: ChallengeDefinition = {
    id: "cr-flat",
    user_id: "test-user",
    account_id: "acct-eval",
    rules: { kind: "clean_run", target_trades: 3, playbook_ids: ["pb-trend"] },
    started_at: "2026-11-17T12:00:00Z",
    ended_at: null,
    calc_version: CHALLENGE_CALC_VERSION,
  };

  const t1 = makeTrade({ id: "t1", entry_time: "2026-11-17T14:35:00Z", exit_time: "2026-11-17T14:50:00Z" });
  const t2 = makeTrade({ id: "t2", entry_time: "2026-11-19T14:35:00Z", exit_time: "2026-11-19T14:50:00Z" });

  // 2026-11-18 has 0 trades, a pre-session plan, and a completed whole-day review with reflection.
  const plan18 = makePlan("2026-11-18");
  const review18 = makeDailyReview({
    session_date: "2026-11-18",
    account_id: null,
    status: "done",
    lesson: "Sat on hands when price stayed inside balance.",
    recorded_at: "2026-11-18T21:15:00Z",
  });

  const now = Date.parse("2026-11-19T22:00:00Z");
  const res = evaluateChallenge(def, [t1, t2], now, {
    plans: [plan18],
    dailyReviews: [review18],
  });

  assert.equal(res.run, 3);
  assert.equal(res.best_run, 3);
  assert.equal(res.state, "passed");
  assert.equal(res.decided_by, "t2");
  assert.deepEqual(res.no_trade_sessions, ["2026-11-18"]);

  // Chronological reset: a broken trade on 2026-11-19 resets the run that included 2026-11-18.
  const broken = makeTrade({
    id: "t-broken",
    entry_time: "2026-11-19T14:35:00Z",
    exit_time: "2026-11-19T14:50:00Z",
    playbook_id: "no-setup",
  });
  const resetRes = evaluateChallenge(def, [t1, broken], now, {
    plans: [plan18],
    dailyReviews: [review18],
  });
  assert.equal(resetRes.run, 0);
  assert.equal(resetRes.best_run, 2);
  assert.equal(resetRes.state, "active");
});

test("RM-H2: unplanned, after-the-fact, or unreviewed no-trade days do NOT advance Clean Run", () => {
  const def: ChallengeDefinition = {
    id: "cr-strict",
    user_id: "test-user",
    account_id: "acct-eval",
    rules: { kind: "clean_run", target_trades: 3, playbook_ids: ["pb-trend"] },
    started_at: "2026-11-17T12:00:00Z",
    ended_at: null,
    calc_version: CHALLENGE_CALC_VERSION,
  };
  const now = Date.parse("2026-11-22T22:00:00Z");

  const validPlan18 = makePlan("2026-11-18");
  const afterFactPlan19 = makePlan("2026-11-19", {
    created_at: "2026-11-19T15:30:00Z", // after 14:30Z anchor
    updated_at: "2026-11-19T15:30:00Z",
  });
  const archivedPlan20 = makePlan("2026-11-20", { archived: true });
  const validPlan21 = makePlan("2026-11-21");

  const draftReview18 = makeDailyReview({
    session_date: "2026-11-18",
    account_id: "acct-eval",
    status: "draft",
    lesson: "Draft only",
    recorded_at: "2026-11-18T21:00:00Z",
  });
  const doneReview19 = makeDailyReview({
    session_date: "2026-11-19",
    account_id: "acct-eval",
    status: "done",
    lesson: "Logged plan after the fact",
    recorded_at: "2026-11-19T21:00:00Z",
  });
  const doneReview20 = makeDailyReview({
    session_date: "2026-11-20",
    account_id: "acct-eval",
    status: "done",
    lesson: "Plan was archived",
    recorded_at: "2026-11-20T21:00:00Z",
  });
  const emptyReflectionReview21 = makeDailyReview({
    session_date: "2026-11-21",
    account_id: "acct-eval",
    status: "done",
    lesson: "   ",
    points: [],
    recorded_at: "2026-11-21T21:00:00Z",
  });

  const res = evaluateChallenge(def, [], now, {
    plans: [validPlan18, afterFactPlan19, archivedPlan20, validPlan21],
    dailyReviews: [draftReview18, doneReview19, doneReview20, emptyReflectionReview21],
  });

  assert.equal(res.run, 0);
  assert.equal(res.best_run, 0);
  assert.equal(res.state, "active");
  assert.equal(res.no_trade_sessions, undefined);
});

test("RM-H1 + RM-H2: replay and sample trades do not affect guardrails or Clean Run", () => {
  const evalAccount = makeAccount({
    id: "acct-eval",
    name: "50K Eval",
    starting_balance_cents: 5_000_000,
    now: "2026-11-17T12:00:00Z",
    mode: "eval",
    rules: { max_loss_cents: 200_000, drawdown: "trailing", daily_loss_cents: 50_000, profit_target_cents: 300_000 },
  });
  const replayAccount = makeAccount({
    id: "acct-replay",
    name: "Weekend Replay",
    starting_balance_cents: 5_000_000,
    now: "2026-11-17T12:00:00Z",
    mode: "replay",
    rules: { max_loss_cents: 200_000, drawdown: "trailing", daily_loss_cents: 50_000 },
  });

  const replayLoss = makeTrade({
    id: "replay-loss",
    account_id: "acct-replay",
    entry_time: "2026-11-18T14:35:00Z",
    exit_time: "2026-11-18T14:45:00Z",
    entry_price: 6000,
    exit_price: 5800, // -$1000 if counted
    playbook_id: "no-setup",
  });
  const sampleLoss = makeTrade({
    id: "sample-loss",
    account_id: "acct-eval",
    is_sample: true,
    entry_time: "2026-11-18T15:00:00Z",
    exit_time: "2026-11-18T15:10:00Z",
    entry_price: 6000,
    exit_price: 5800,
    playbook_id: "no-setup",
  });

  // Guardrails on eval account ignore sample and replay trades.
  const evalGuardrails = evaluateAccountGuardrails(evalAccount, [replayLoss, sampleLoss], "2026-11-18");
  assert.equal(evalGuardrails.balance_cents, 5_000_000);
  assert.equal(evalGuardrails.closed_trades, 0);
  assert.equal(evalGuardrails.status, "clear");
  assert.equal(evalGuardrails.daily?.remaining_cents, 50_000);

  // Guardrails on replay account itself exclude replay trades.
  const replayGuardrails = evaluateAccountGuardrails(replayAccount, [replayLoss], "2026-11-18");
  assert.equal(replayGuardrails.balance_cents, 5_000_000);
  assert.equal(replayGuardrails.closed_trades, 0);
  assert.equal(replayGuardrails.daily?.remaining_cents, 50_000);

  // Clean Run ignores replay & sample trades and still credits 2026-11-18 as a planned+reviewed zero-trade day.
  const def: ChallengeDefinition = {
    id: "cr-replay-isolation",
    user_id: "test-user",
    account_id: null,
    rules: { kind: "clean_run", target_trades: 3, playbook_ids: ["pb-trend"] },
    started_at: "2026-11-17T12:00:00Z",
    ended_at: null,
    calc_version: CHALLENGE_CALC_VERSION,
  };
  const plan18 = makePlan("2026-11-18");
  const review18 = makeDailyReview({
    session_date: "2026-11-18",
    account_id: null,
    status: "done",
    lesson: "Passed on replay practice; stayed flat in live.",
    recorded_at: "2026-11-18T21:15:00Z",
  });
  const cr = evaluateChallenge(def, [replayLoss, sampleLoss], Date.parse("2026-11-18T22:00:00Z"), {
    accounts: [evalAccount, replayAccount],
    plans: [plan18],
    dailyReviews: [review18],
  });
  assert.equal(cr.run, 1);
  assert.deepEqual(cr.no_trade_sessions, ["2026-11-18"]);
  assert.equal(cr.points.length, 0);
});

test("RM-H1: account guardrails integer-cent buffer math across clear, caution, breached, and unconfigured", () => {
  const unconfigured = makeAccount({
    id: "acct-unconf",
    name: "No Limits",
    starting_balance_cents: 2_500_000,
    now: "2026-11-17T12:00:00Z",
  });
  const resUnconf = evaluateAccountGuardrails(unconfigured, [], "2026-11-17");
  assert.equal(resUnconf.status, "unconfigured");
  assert.equal(resUnconf.daily, null);
  assert.equal(resUnconf.drawdown, null);
  assert.equal(resUnconf.profit_target, null);

  const evalAcct = makeAccount({
    id: "acct-eval",
    name: "50K Eval",
    starting_balance_cents: 5_000_000, // $50,000.00
    now: "2026-11-17T12:00:00Z",
    mode: "eval",
    rules: {
      max_loss_cents: 200_000, // $2,000.00
      drawdown: "trailing",
      daily_loss_cents: 50_000, // $500.00
      profit_target_cents: 300_000, // $3,000.00
    },
  });

  // Day 1: +$200 -> clear
  const win200 = makeTrade({
    id: "win-200",
    entry_time: "2026-11-17T14:35:00Z",
    exit_time: "2026-11-17T14:45:00Z",
    entry_price: 6000,
    exit_price: 6040, // +40 pts * $5 = +$200.00 = +20,000 cents
  });
  const resClear = evaluateAccountGuardrails(evalAcct, [win200], "2026-11-17");
  assert.equal(resClear.status, "clear");
  assert.equal(resClear.balance_cents, 5_020_000);
  assert.equal(resClear.peak_cents, 5_020_000);
  assert.equal(resClear.drawdown?.floor_cents, 4_820_000);
  assert.equal(resClear.drawdown?.buffer_cents, 200_000);
  assert.equal(resClear.daily?.remaining_cents, 70_000);
  assert.equal(resClear.profit_target?.remaining_cents, 280_000);
  assert.equal(resClear.profit_target?.summary_text.toLowerCase().includes("take a trade"), false);

  // Day 2: -$400 -> 20% of $500 daily room left -> caution, true minus formatted
  const loss400 = makeTrade({
    id: "loss-400",
    entry_time: "2026-11-18T14:35:00Z",
    exit_time: "2026-11-18T14:45:00Z",
    entry_price: 6000,
    exit_price: 5920, // -80 pts * $5 = -$400.00 = -40,000 cents
  });
  const resCaution = evaluateAccountGuardrails(evalAcct, [win200, loss400], "2026-11-18");
  assert.equal(resCaution.status, "caution");
  assert.equal(resCaution.daily?.remaining_cents, 10_000);
  assert.equal(resCaution.daily?.formatted_session_pnl, "−$400.00");
  assert.equal(resCaution.drawdown?.buffer_cents, 160_000);

  // Day 2: another -$100 -> -$500 daily limit touched -> breached
  const loss100 = makeTrade({
    id: "loss-100",
    entry_time: "2026-11-18T15:00:00Z",
    exit_time: "2026-11-18T15:10:00Z",
    entry_price: 6000,
    exit_price: 5980, // -20 pts * $5 = -$100.00
  });
  const resBreached = evaluateAccountGuardrails(evalAcct, [win200, loss400, loss100], "2026-11-18");
  assert.equal(resBreached.status, "breached");
  assert.equal(resBreached.daily?.breached, true);
  assert.equal(resBreached.daily?.remaining_cents, 0);
  assert.equal(resBreached.drawdown?.breached, false);

  // Trailing EOD mode respects session boundaries: Day 1 +$200 sets EOD peak for Day 2, but not intraday on Day 1.
  const eodAcct = makeAccount({
    id: "acct-eod",
    name: "EOD Eval",
    starting_balance_cents: 5_000_000,
    now: "2026-11-17T12:00:00Z",
    rules: { max_loss_cents: 200_000, drawdown: "trailing_eod" },
  });
  const eodWin200 = { ...win200, account_id: "acct-eod" };
  const eodLoss400 = { ...loss400, account_id: "acct-eod" };
  const eodIntraday = evaluateAccountGuardrails(eodAcct, [eodWin200], "2026-11-17");
  assert.equal(eodIntraday.balance_cents, 5_020_000);
  assert.equal(eodIntraday.peak_cents, 5_000_000);
  assert.equal(eodIntraday.drawdown?.floor_cents, 4_800_000);

  const eodNextDay = evaluateAccountGuardrails(eodAcct, [eodWin200, eodLoss400], "2026-11-18");
  assert.equal(eodNextDay.peak_cents, 5_020_000);
  assert.equal(eodNextDay.drawdown?.floor_cents, 4_820_000);
  assert.equal(eodNextDay.drawdown?.buffer_cents, 160_000);
});
