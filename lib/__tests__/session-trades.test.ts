// Pure adapter: real session trades with no look-ahead, separated workspaces and honest unknowns.
import test from "node:test";
import assert from "node:assert/strict";
import { resolveAgentAccountScope } from "../agent/account-scope-params.ts";
import { buildSessionTradeContext, summarizeSessionTrades } from "../daily-flow/session-trades.ts";
import type { TradeRecord } from "../trades.ts";
import type { TradingAccount } from "../accounts.ts";
import type { PracticeSession } from "../practice-sessions.ts";

const LIVE = { id: "acc-live", user_id: "u1", environment: "trading", r_size_cents: 30_000 } as unknown as TradingAccount;
const PRAC = { id: "acc-prac", user_id: "u1", environment: "practice", mode: "replay", r_size_cents: 30_000 } as unknown as TradingAccount;
const ACCOUNTS = [LIVE, PRAC];
const DATE = "2026-11-25";
const AT = Date.parse("2026-11-25T15:00:00Z");

function trade(overrides: Record<string, unknown> = {}): TradeRecord {
  return {
    id: "t1", user_id: "u1", account_id: "acc-live", symbol: "MES", direction: "LONG", quantity: 1, status: "closed",
    entry_price: 6000, exit_price: 6004, entry_time: "2026-11-25T14:30:00Z", exit_time: "2026-11-25T14:50:00Z",
    is_sample: false, practice_session_id: null, r_size_cents: 1000,
    quick_tags: [], checklist_state: [], sparkline: [], partial_exits: [], stop_moves: [], pre_trade_thesis: "", management_notes: "", note: "", post_exit_notes: "", ...overrides,
  } as unknown as TradeRecord;
}
const tradingScope = () => {
  const r = resolveAgentAccountScope({ workspace: "trading", accountId: null, accountIds: null, practiceSessionId: null, includeReplay: false }, ACCOUNTS);
  assert.ok(r.ok); return r.value;
};
const build = (trades: TradeRecord[], asOfMs = AT, scope = tradingScope()) =>
  buildSessionTradeContext({ sessionDate: DATE, asOfMs, scope, accounts: ACCOUNTS, trades });

test("no look-ahead: later entries vanish and later exits stay open with null R", () => {
  const ctx = build([trade(), trade({ id: "late-entry", entry_time: "2026-11-25T15:10:00Z", exit_time: "2026-11-25T15:20:00Z" }),
    trade({ id: "late-exit", exit_time: "2026-11-25T15:30:00Z" })]);
  assert.deepEqual(ctx.trades.map((t) => t.id).sort(), ["late-exit", "t1"]);
  const open = ctx.trades.find((t) => t.id === "late-exit")!;
  assert.deepEqual([open.state, open.outcome, open.resultR, open.exitTime], ["open", null, null, null]);
  const closed = ctx.trades.find((t) => t.id === "t1")!;
  assert.deepEqual([closed.state, closed.outcome, closed.resultR, closed.rSizeSource], ["closed", "win", 2, "trade"]);
  assert.doesNotMatch(JSON.stringify(summarizeSessionTrades(ctx)), /late-entry/);
});

test("an unknown R makes the total null and is counted; open trades stay out of it", () => {
  const ctx = build([trade(), trade({ id: "bad", exit_price: null }), trade({ id: "open", status: "open", exit_time: null, exit_price: null })]);
  const s = summarizeSessionTrades(ctx);
  assert.equal(s.totalResultR, null);
  assert.equal(s.unknownResultCount, 1);
  assert.equal(s.openCount, 1);
  assert.equal(s.closedCount, 2);
  const clean = summarizeSessionTrades(build([trade(), trade({ id: "t2", exit_price: 5996 })]));
  assert.equal(clean.totalResultR, 0);
  assert.deepEqual([clean.wins, clean.losses], [1, 1]);
});

test("a trade's frozen R wins over the account R", () => {
  const row = build([trade({ r_size_cents: 2000 }), trade({ id: "acct", r_size_cents: null })]).trades;
  assert.equal(row.find((t) => t.id === "t1")?.resultR, 1);
  const acct = row.find((t) => t.id === "acct")!;
  assert.equal(acct.rSizeSource, "account");
  assert.ok(Math.abs((acct.resultR ?? 0) - 20 / 300) < 1e-9); // $20 gross / $300
});

test("trading and practice are never mixed; samples are excluded", () => {
  const practice = trade({ id: "prac", account_id: "acc-prac", practice_session_id: "p1" });
  const sample = trade({ id: "sample", is_sample: true });
  const trading = build([trade(), practice, sample]);
  assert.deepEqual(trading.trades.map((t) => t.id), ["t1"]);
  assert.equal(trading.workspace, "trading");

  const pass = { id: "p1", user_id: "u1", account_id: "acc-prac", market_date: DATE, trade_ids: [] } as unknown as PracticeSession;
  const scope = resolveAgentAccountScope({ workspace: null, accountId: null, accountIds: null, practiceSessionId: "p1", includeReplay: false }, ACCOUNTS, pass);
  assert.ok(scope.ok);
  const replay = build([trade(), practice, sample], AT, scope.value);
  assert.deepEqual(replay.trades.map((t) => t.id), ["prac"]);
  assert.deepEqual([replay.workspace, replay.practiceSessionId], ["practice", "p1"]);
});

test("the evening-before Globex trade belongs to the next session date", () => {
  const evening = trade({ id: "eve", entry_time: "2026-11-24T23:30:00Z", exit_time: "2026-11-24T23:50:00Z" });
  assert.deepEqual(build([evening]).trades.map((t) => t.id), ["eve"]);
  assert.equal(build([evening]).sessionClosed, false);
  assert.equal(build([], Date.parse("2026-11-25T23:00:00Z")).sessionClosed, true);
});

test("a verified empty session says so", () => {
  const s = summarizeSessionTrades(build([]));
  assert.deepEqual([s.sessionState, s.tradesCount, s.totalResultR], ["verified-empty", 0, 0]);
  assert.match(s.summaryText, /Verified empty/);
});

test("every closed trade with a known R is counted once as a win, loss or scratch", () => {
  const partial = { quantity: 2, partial_exits: [{ quantity: 1, price: 6002, time: "2026-11-25T14:40:00Z" }] };
  const ctx = build([trade(), trade({ id: "loss", exit_price: 5996 }), trade({ id: "flat", exit_price: 6000 }),
    trade({ id: "partial", ...partial }), trade({ id: "odd-stop", stop_loss_price: 6010, initial_stop_price: 6010 }),
    trade({ id: "short", direction: "SHORT", exit_price: 5990 })]);
  const s = summarizeSessionTrades(ctx);
  assert.equal(s.closedCount, 6);
  assert.equal(s.wins + s.losses + s.scratches, s.closedCount - s.unknownResultCount);
  for (const row of ctx.trades) assert.equal(row.outcome === null, row.resultR === null, row.id);
});
