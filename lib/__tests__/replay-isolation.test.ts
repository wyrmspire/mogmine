import assert from "node:assert/strict";
import { test } from "node:test";
import { makeAccount } from "../accounts.ts";
import { dayStats, filterByAccountScope, runningStats } from "../selectors.ts";
import { buildSessionSummary } from "../session-summary.ts";
import { evaluateChallenge } from "../challenges.ts";
import type { ChallengeDefinition } from "../challenges.ts";
import { selectReviewQueue, selectReviewQueueIds } from "../review-queue.ts";
import { labView } from "../playbook-lab.ts";
import { EXECUTION_TAGS, PLAYBOOK_SEEDS, SETUP_TAGS } from "../playbooks.ts";
import { resolveRSize, resultR } from "../r-size.ts";
import { normalizeTrade } from "../trades.ts";
import { buildBackup, parseBackupFile } from "../journal-backup.ts";
import { sanitizeAccountsBackup } from "../accounts-store.ts";

test("replay trades remain scoped and cannot change canonical totals or challenge state", () => {
  const real = makeAccount({ id: "real", name: "Live", starting_balance_cents: 5_000_000, now: "2026-11-20T00:00:00Z", mode: "eval", r_size_cents: 30_000 });
  const replay = makeAccount({ id: "replay", name: "Replay", starting_balance_cents: 0, now: "2026-11-20T00:00:00Z", mode: "replay", r_size_cents: 30_000 });
  const liveTrade = normalizeTrade({ id: "live-trade", symbol: "MES", direction: "LONG", quantity: 1, account_id: real.id,
    entry_time: "2026-11-23T15:00:00Z", exit_time: "2026-11-23T15:05:00Z", entry_price: 7000, exit_price: 7002, stop_loss_price: 6995 });
  const replayTrade = normalizeTrade({ id: "replay-trade", symbol: "MES", direction: "LONG", quantity: 2, account_id: replay.id,
    entry_time: "2026-11-23T15:10:00Z", exit_time: "2026-11-23T15:15:00Z", entry_price: 7000, exit_price: 6900, stop_loss_price: 6995 });
  const accounts = [real, replay];
  const canonicalBefore = runningStats([liveTrade], "2026-11-24T00:00:00Z", { accounts }).overall;
  const canonicalAfter = runningStats([liveTrade, replayTrade], "2026-11-24T00:00:00Z", { accounts }).overall;
  assert.deepEqual(canonicalAfter, canonicalBefore);
  assert.deepEqual(filterByAccountScope([liveTrade, replayTrade], accounts, "real").map((item) => item.id), ["live-trade"]);
  assert.deepEqual(filterByAccountScope([liveTrade, replayTrade], accounts, "replay").map((item) => item.id), ["replay-trade"]);

  const challenge: ChallengeDefinition = { id: "live-challenge", user_id: "u", account_id: null, calc_version: 1,
    started_at: "2026-11-20T00:00:00Z", ended_at: null,
    rules: { kind: "drawdown", max_drawdown_cents: 30_000, sessions: 5 } };
  assert.equal(evaluateChallenge(challenge, [liveTrade, replayTrade], Date.parse("2026-11-24T00:00:00Z"), { accounts }).state, "active");
});

test("replay accounts and trades survive backup round-trip without becoming canonical", () => {
  const replay = makeAccount({ id: "replay-backup", name: "Practice", starting_balance_cents: 0, now: "2026-11-20T00:00:00Z", mode: "replay", r_size_cents: 30_000 });
  const replayTrade = normalizeTrade({ id: "replay-backup-trade", symbol: "MES", direction: "SHORT", quantity: 1, account_id: replay.id,
    entry_time: "2026-11-23T15:00:00Z", exit_time: "2026-11-23T15:05:00Z", entry_price: 7000, exit_price: 6990, stop_loss_price: 7005 });
  const accountData = sanitizeAccountsBackup({ accounts: [replay], checks: [] });
  assert.ok(accountData);
  assert.equal(accountData.accounts[0].mode, "replay");
  const result = parseBackupFile(JSON.stringify(buildBackup([replayTrade], undefined, undefined, accountData)));
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.trades[0].account_id, "replay-backup");
  assert.equal(result.accounts?.accounts[0].mode, "replay");
  assert.equal(runningStats(result.trades, "2026-11-24T00:00:00Z", { accounts: result.accounts?.accounts }).overall.tradeCount, 0);
});

test("RM-G4: closed winning & losing replay trades have zero effect across the live consumer matrix unless explicitly queried", () => {
  const DAY = "2026-11-23";
  const NOW = "2026-11-24T00:00:00Z";
  const NOW_MS = Date.parse(NOW);
  const live = makeAccount({ id: "live-1", name: "Eval 50K", starting_balance_cents: 5_000_000, now: "2026-11-20T00:00:00Z", mode: "eval", r_size_cents: 30_000 });
  const replay = makeAccount({ id: "replay-1", name: "Bar Replay", starting_balance_cents: 0, now: "2026-11-20T00:00:00Z", mode: "replay", r_size_cents: 30_000 });
  const accounts = [live, replay];
  const rule = { id: "r1", label: "Setup confirmed", checked: true };

  const liveWin = normalizeTrade({
    id: "live-win",
    symbol: "MES",
    direction: "LONG",
    quantity: 1,
    account_id: live.id,
    entry_time: `${DAY}T15:00:00Z`,
    exit_time: `${DAY}T15:10:00Z`,
    entry_price: 7000,
    exit_price: 7010, // +$50
    stop_loss_price: 6995,
    initial_stop_price: 6995,
    playbook_id: "orb-reclaim",
    quick_tags: ["Level Sweep"],
    checklist_state: [rule],
    review_status: "new",
  });

  const replayWin = normalizeTrade({
    id: "replay-win",
    symbol: "MES",
    direction: "LONG",
    quantity: 4,
    account_id: replay.id,
    entry_time: `${DAY}T15:20:00Z`,
    exit_time: `${DAY}T15:30:00Z`,
    entry_price: 7000,
    exit_price: 7050, // +$1,000
    stop_loss_price: 6995,
    initial_stop_price: 6995,
    playbook_id: "orb-reclaim",
    quick_tags: ["Level Sweep"],
    checklist_state: [rule],
    review_status: "new",
  });

  const replayLoss = normalizeTrade({
    id: "replay-loss",
    symbol: "MES",
    direction: "LONG",
    quantity: 4,
    account_id: replay.id,
    entry_time: `${DAY}T15:40:00Z`,
    exit_time: `${DAY}T15:50:00Z`,
    entry_price: 7000,
    exit_price: 6950, // -$1,000
    stop_loss_price: 6995,
    initial_stop_price: 6995,
    playbook_id: "no-setup",
    quick_tags: ["Revenge"],
    checklist_state: [{ id: "r1", label: "Setup confirmed", checked: false }],
    review_status: "new",
  });

  const liveOnly = [liveWin];
  const mixed = [liveWin, replayWin, replayLoss];

  // 1. runningStats (live default vs explicit includeReplay: true)
  const rsLiveOnly = runningStats(liveOnly, NOW, { accounts });
  const rsMixed = runningStats(mixed, NOW, { accounts });
  assert.deepEqual(rsMixed.overall, rsLiveOnly.overall);
  assert.deepEqual(rsMixed.thisWeek, rsLiveOnly.thisWeek);
  assert.deepEqual(rsMixed.thisMonth, rsLiveOnly.thisMonth);
  assert.deepEqual(rsMixed.byPlaybook, rsLiveOnly.byPlaybook);
  assert.deepEqual(rsMixed.byTag, rsLiveOnly.byTag);
  const rsWithReplay = runningStats(mixed, NOW, { accounts, includeReplay: true });
  assert.equal(rsWithReplay.overall.tradeCount, 3);

  // 2. Today live dayStats (scoped via filterByAccountScope(..., "real") vs explicit "replay")
  const liveDay = dayStats(filterByAccountScope(mixed, accounts, "real"), { accounts });
  assert.deepEqual(liveDay, dayStats(liveOnly, { accounts }));
  assert.equal(liveDay.count, 1);
  assert.equal(liveDay.gross, 50);
  const replayDay = dayStats(filterByAccountScope(mixed, accounts, "replay"), { accounts });
  assert.equal(replayDay.count, 2);
  assert.equal(replayDay.gross, 0);

  // 3. buildSessionSummary
  const summaryLiveOnly = buildSessionSummary({ sessionDate: DAY, plans: [], trades: liveOnly, accounts });
  const summaryMixed = buildSessionSummary({ sessionDate: DAY, plans: [], trades: mixed, accounts });
  assert.equal(summaryMixed.counts.real, summaryLiveOnly.counts.real);
  assert.equal(summaryMixed.counts.real, 1);
  assert.equal(summaryMixed.counts.replay, 2);
  assert.deepEqual(summaryMixed.plan, summaryLiveOnly.plan);
  assert.deepEqual(summaryMixed.review, summaryLiveOnly.review);
  assert.deepEqual(summaryMixed.process, summaryLiveOnly.process);

  // 4. evaluateChallenge (Drawdown Defender & Clean Run)
  const drawdownDef: ChallengeDefinition = {
    id: "dd-live",
    user_id: "u",
    account_id: null,
    calc_version: 1,
    started_at: "2026-11-20T00:00:00Z",
    ended_at: null,
    rules: { kind: "drawdown", max_drawdown_cents: 40_000, sessions: 5 },
  };
  assert.deepEqual(
    evaluateChallenge(drawdownDef, mixed, NOW_MS, { accounts }),
    evaluateChallenge(drawdownDef, liveOnly, NOW_MS, { accounts }),
  );
  assert.equal(
    evaluateChallenge({ ...drawdownDef, id: "dd-replay", account_id: replay.id }, mixed, NOW_MS, { accounts }).state,
    "failed",
  );

  const cleanRunDef: ChallengeDefinition = {
    id: "cr-live",
    user_id: "u",
    account_id: null,
    calc_version: 1,
    started_at: "2026-11-20T00:00:00Z",
    ended_at: null,
    rules: { kind: "clean_run", target_trades: 2, playbook_ids: ["orb-reclaim"] },
  };
  const crLiveOnly = evaluateChallenge(cleanRunDef, liveOnly, NOW_MS, { accounts });
  const crMixed = evaluateChallenge(cleanRunDef, mixed, NOW_MS, { accounts });
  assert.deepEqual(crMixed, crLiveOnly);
  assert.equal(crMixed.state, "active");
  assert.equal(crMixed.run, 1);
  const crReplay = evaluateChallenge({ ...cleanRunDef, id: "cr-replay", account_id: replay.id }, mixed, NOW_MS, { accounts });
  assert.equal(crReplay.points.length, 2);
  assert.equal(crReplay.run, 0);

  // 5. selectReviewQueue (lib/review-queue.ts)
  assert.deepEqual(selectReviewQueueIds(mixed, { accounts }), ["live-win"]);
  assert.equal(selectReviewQueue(mixed, { accounts, includeReplay: true }).length, 3);

  // 6. Playbook Lab live summaries (scoped to real vs explicit replay)
  const tags = { setup: SETUP_TAGS, execution: EXECUTION_TAGS };
  const rOf = (trade: ReturnType<typeof normalizeTrade>) => resultR(trade, resolveRSize(trade, accounts));
  const labLiveOnly = labView(PLAYBOOK_SEEDS, tags, liveOnly, { includeSamples: false, now: NOW_MS, rOf });
  const labRealScoped = labView(PLAYBOOK_SEEDS, tags, filterByAccountScope(mixed, accounts, "real"), { includeSamples: false, now: NOW_MS, rOf });
  assert.deepEqual(labRealScoped, labLiveOnly);
  assert.equal(labRealScoped.counts.trades, 1);
  assert.equal(labRealScoped.gaps.impulseCount, 0);

  const labReplayScoped = labView(PLAYBOOK_SEEDS, tags, filterByAccountScope(mixed, accounts, "replay"), { includeSamples: false, now: NOW_MS, rOf });
  assert.equal(labReplayScoped.counts.trades, 2);
  assert.equal(labReplayScoped.gaps.impulseCount, 1);
});
