import test from "node:test";
import assert from "node:assert";
import { buildPlaybookEvidence } from "../playbook-evidence.ts";
import { playbookCardData } from "../playbook-card.ts";
import { binderView } from "../playbook-binder.ts";
import { labView } from "../playbook-lab.ts";
import { normalizeTrade } from "../trades.ts";
import type { TradeRecord } from "../trades.ts";
import { makeAccount } from "../accounts.ts";
import type { TradingAccount } from "../accounts.ts";
import type { Playbook } from "../playbooks.ts";
import type { PracticeSession } from "../practice-sessions.ts";
import { DEFAULT_OWNER_USER_ID } from "../trades.ts";

const makeTestAccount = (id: string, name: string, mode: "eval" | "replay", environment: "trading" | "practice"): TradingAccount =>
  makeAccount({ id, name, mode, environment, starting_balance_cents: 5_000_000, now: "2026-11-01T00:00:00Z" });

const makeTestTrade = (id: string, account_id: string, entry_time: string, exit_time: string, exit_price: number): TradeRecord =>
  normalizeTrade({
    id,
    user_id: "u1",
    account_id,
    playbook_id: "pb-1",
    symbol: "MES",
    direction: "LONG",
    entry_time,
    exit_time,
    entry_price: 5000,
    exit_price,
    stop_loss_price: 4990,
    initial_stop_price: 4990,
    quantity: 1,
    checklist_state: [{ id: "r1", label: "Rule 1", checked: true }],
    quick_tags: [],
  });

const practiceSession: PracticeSession = {
  id: "pass-1", user_id: DEFAULT_OWNER_USER_ID, account_id: "acc-practice", title: "Pass", market_date: "2026-11-02",
  cursor_time: "2026-11-02T10:30:00Z", playbook_id: "pb-1", playbook_version: 2, plan_id: null,
  trade_ids: ["t2"], call_ids: [], review_id: null, lesson: "", status: "completed",
  started_at: "2026-11-02T10:00:00Z", updated_at: "2026-11-02T10:30:00Z", completed_at: "2026-11-02T10:30:00Z",
};

test("three-tier playbook evidence build and separation", () => {
  const accounts: TradingAccount[] = [
    makeTestAccount("acc-live", "Eval Account", "eval", "trading"),
    makeTestAccount("acc-practice", "Backtest Reps", "replay", "practice"),
  ];

  const trades: TradeRecord[] = [
    makeTestTrade("t1", "acc-live", "2026-11-01T10:00:00Z", "2026-11-01T10:30:00Z", 5010),
    makeTestTrade("t2", "acc-practice", "2026-11-02T10:00:00Z", "2026-11-02T10:30:00Z", 5020),
  ];
  trades[1].practice_session_id = "pass-1";

  const labRuns = [
    { playbookId: "pb-1", matches: 15, sessions: 3, netR: 4.5, validated: true },
  ];

  const evidence = buildPlaybookEvidence("pb-1", {
    trades,
    accounts,
    labRuns,
    playbookVersion: 2,
    practiceSessions: [practiceSession],
  });

  assert.equal(evidence.playbookId, "pb-1");
  assert.equal(evidence.playbookVersion, 2);
  assert.equal(evidence.lab.runs, 1);
  assert.equal(evidence.lab.matches, 15);
  assert.equal(evidence.lab.hypothetical, true);
  assert.equal(evidence.lab.early, true);

  assert.equal(evidence.practice.reps, 1);
  assert.equal(evidence.practice.early, true);
  assert.equal(evidence.practice.rulesFollowed.formatted, "1/1 · early");

  assert.equal(evidence.trading.trades, 1);
  assert.equal(evidence.trading.early, true);
  assert.equal(evidence.trading.rulesFollowed.formatted, "1/1 · early");
});

test("playbook card, binder, and lab route trade filtering without silent practice mixing", () => {
  const accounts: TradingAccount[] = [
    makeTestAccount("acc-live", "Live", "eval", "trading"),
    makeTestAccount("acc-practice", "Practice", "replay", "practice"),
  ];

  const playbooks: Playbook[] = [
    {
      id: "pb-1",
      user_id: "u1",
      name: "Opening Range Breakout",
      default_style: "scalp",
      checklist_rules: [{ id: "r1", label: "Volume spike" }],
      archived: false,
    },
  ];

  const trades: TradeRecord[] = [
    makeTestTrade("t-live", "acc-live", "2026-11-01T10:00:00Z", "2026-11-01T10:30:00Z", 5010),
    makeTestTrade("t-practice", "acc-practice", "2026-11-02T10:00:00Z", "2026-11-02T10:30:00Z", 5050),
  ];

  const cardData = playbookCardData(playbooks[0], trades, [], Date.now(), undefined, accounts);
  assert.equal(cardData.stats.trades, 1);

  const binder = binderView(playbooks, trades, [], Date.now(), undefined, accounts);
  assert.equal(binder.cards.length, 1);
  assert.equal(binder.cards[0].stats.trades, 1);

  const lab = labView(playbooks, { setup: [], execution: [] }, trades, {
    includeSamples: false,
    now: Date.now(),
    accounts,
  });
  assert.equal(lab.playbooks[0].n, 1);
});
