import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createJournalCommands,
  parseChallengeRecord as parseChallengeFromCommands,
} from "../commands/journal-commands.ts";
import {
  accountParser,
  balanceCheckParser,
  callParser,
  dailyReviewParser,
  derivedFieldIn,
  parseChallengeRecord,
  parseTrade,
  withFrozenRSize,
  withoutDerived,
} from "../commands/journal-command-helpers.ts";
import { DEFAULT_R_SIZE_CENTS } from "../r-size.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function countLines(relPath: string): number {
  const source = readFileSync(path.join(root, relPath), "utf8");
  if (!source) return 0;
  const count = source.split(/\r\n|\r|\n/).length;
  return count - (/(?:\r\n|\r|\n)$/.test(source) ? 1 : 0);
}

test("split production modules stay strictly at or below 450 lines", () => {
  const files = [
    "components/StrategyLabWorkspace.tsx",
    "components/StrategyLabHeader.tsx",
    "lib/commands/journal-commands.ts",
    "lib/commands/journal-command-helpers.ts",
  ];
  for (const file of files) {
    const lines = countLines(file);
    assert.ok(lines > 0 && lines <= 450, `${file} has ${lines} lines (expected <= 450)`);
  }
});

test("journal-commands keeps public exports intact after splitting helpers", () => {
  assert.equal(typeof createJournalCommands, "function");
  assert.equal(parseChallengeFromCommands, parseChallengeRecord);
});

test("extracted journal-command-helpers validate trades, accounts, checks, calls, reviews, and challenges", () => {
  const nowMs = Date.parse("2026-11-21T12:00:00Z");
  const validTrade = {
    id: "t-split-1",
    symbol: "MES",
    direction: "LONG",
    quantity: 1,
    entry_time: "2026-11-20T15:00:00Z",
    exit_time: "2026-11-20T15:30:00Z",
    entry_price: 7600.25,
    exit_price: 7602.25,
    stop_loss_price: 7598.25,
  };

  const okTrade = parseTrade(validTrade, nowMs);
  assert.equal(okTrade.ok, true);
  if (okTrade.ok) {
    const frozen = withFrozenRSize(okTrade.value, { accounts: [], prefs: null });
    assert.equal(frozen.r_size_cents, DEFAULT_R_SIZE_CENTS);
    const kept = withFrozenRSize({ ...okTrade.value, r_size_cents: 50_000 }, { accounts: [], prefs: null });
    assert.equal(kept.r_size_cents, 50_000);
    const forced = withFrozenRSize({ ...okTrade.value, r_size_cents: 50_000 }, { accounts: [], prefs: null }, true);
    assert.equal(forced.r_size_cents, DEFAULT_R_SIZE_CENTS);
  }

  const badTick = parseTrade({ ...validTrade, entry_price: 7600.3 }, nowMs);
  assert.equal(badTick.ok, false);

  const badAccount = accountParser({ id: "a-1", name: "Eval", starting_balance_cents: 50000.5 });
  assert.equal(badAccount.ok, false);

  const okAccount = accountParser({ id: "a-1", name: "Eval", starting_balance_cents: 5000000, mode: "eval" });
  assert.equal(okAccount.ok, true);

  const badCheck = balanceCheckParser({ id: "bc-1", account_id: "a-1", at: "2026-11-20T15:00:00Z", balance_cents: 12.5 });
  assert.equal(badCheck.ok, false);

  const badCall = callParser({ id: "c-1", kind: "stop_here", price: 7600.25 });
  assert.equal(badCall.ok, false);

  const badReview = dailyReviewParser({ id: "dr-1", session_date: "not-a-date", recorded_at: "2026-11-20T16:00:00Z" });
  assert.equal(badReview.ok, false);

  const badChallenge = parseChallengeRecord({ id: "ch-1", account_id: "   " });
  assert.equal(badChallenge.ok, false);
});

test("derivedFieldIn and withoutDerived detect and strip derived trade fields", () => {
  const raw = { id: "t-1", net_pnl: 100, entry_price: 7600 };
  assert.equal(derivedFieldIn("trades", raw), "net_pnl");
  const cleaned = withoutDerived("trades", raw);
  assert.equal(Object.hasOwn(cleaned, "net_pnl"), false);
  assert.equal(cleaned.entry_price, 7600);
});
