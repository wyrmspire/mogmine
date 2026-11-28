import assert from "node:assert/strict";
import { test } from "node:test";
import { makeAccount } from "../accounts.ts";
import { filterByAccountScope, runningStats } from "../selectors.ts";
import { evaluateChallenge } from "../challenges.ts";
import type { ChallengeDefinition } from "../challenges.ts";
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
