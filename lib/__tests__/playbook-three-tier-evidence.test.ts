import test from "node:test";
import assert from "node:assert";
import { buildPlaybookEvidence } from "../playbook-evidence.ts";
import { playbookExample, playbookCardData } from "../playbook-card.ts";
import { binderView } from "../playbook-binder.ts";
import { labView } from "../playbook-lab.ts";
import type { TradeRecord } from "../trades.ts";
import type { TradingAccount } from "../accounts.ts";
import type { Playbook } from "../playbooks.ts";

test("three-tier playbook evidence build and separation", () => {
  const accounts: TradingAccount[] = [
    { id: "acc-live", name: "Eval Account", mode: "eval", environment: "trading" },
    { id: "acc-practice", name: "Backtest Reps", mode: "replay", environment: "practice" },
  ];

  const trades: TradeRecord[] = [
    {
      id: "t1",
      user_id: "u1",
      account_id: "acc-live",
      playbook_id: "pb-1",
      direction: "LONG",
      entry_time: "2026-11-01T10:00:00Z",
      exit_time: "2026-11-01T10:30:00Z",
      entry_price: 5000,
      exit_price: 5010,
      initial_stop: 4990,
      quantity: 1,
      checklist_state: [{ rule_id: "r1", checked: true }],
      quick_tags: [],
    },
    {
      id: "t2",
      user_id: "u1",
      account_id: "acc-practice",
      playbook_id: "pb-1",
      direction: "LONG",
      entry_time: "2026-11-02T10:00:00Z",
      exit_time: "2026-11-02T10:30:00Z",
      entry_price: 5000,
      exit_price: 5020,
      initial_stop: 4990,
      quantity: 1,
      checklist_state: [{ rule_id: "r1", checked: true }],
      quick_tags: [],
    },
  ];

  const labRuns = [
    { playbookId: "pb-1", matches: 15, sessions: 3, netR: 4.5, validated: true },
  ];

  const evidence = buildPlaybookEvidence("pb-1", {
    trades,
    accounts,
    labRuns,
    playbookVersion: 2,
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
    { id: "acc-live", name: "Live", mode: "eval", environment: "trading" },
    { id: "acc-practice", name: "Practice", mode: "replay", environment: "practice" },
  ];

  const playbooks: Playbook[] = [
    {
      id: "pb-1",
      user_id: "u1",
      name: "Opening Range Breakout",
      checklist_rules: [{ id: "r1", label: "Volume spike" }],
      archived: false,
      pinned_example_trade_id: null,
      version: 1,
      created_at: "",
      updated_at: "",
    },
  ];

  const trades: TradeRecord[] = [
    {
      id: "t-live",
      user_id: "u1",
      account_id: "acc-live",
      playbook_id: "pb-1",
      direction: "LONG",
      entry_time: "2026-11-01T10:00:00Z",
      exit_time: "2026-11-01T10:30:00Z",
      entry_price: 5000,
      exit_price: 5010,
      initial_stop: 4990,
      quantity: 1,
      checklist_state: [{ rule_id: "r1", checked: true }],
      quick_tags: [],
    },
    {
      id: "t-practice",
      user_id: "u1",
      account_id: "acc-practice",
      playbook_id: "pb-1",
      direction: "LONG",
      entry_time: "2026-11-02T10:00:00Z",
      exit_time: "2026-11-02T10:30:00Z",
      entry_price: 5000,
      exit_price: 5050,
      initial_stop: 4990,
      quantity: 1,
      checklist_state: [{ rule_id: "r1", checked: true }],
      quick_tags: [],
    },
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
