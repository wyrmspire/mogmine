import test from "node:test";
import assert from "node:assert";
import { makeDailyReview } from "../daily-review.ts";
import { upsertDailyReview, resetDailyReviewsForTests } from "../daily-review-store.ts";
import { unlinkedPracticeTrades, type PracticeSession } from "../practice-sessions.ts";
import { makeAccount, type TradingAccount } from "../accounts.ts";
import { normalizeTrade, type TradeRecord } from "../trades.ts";

function dayReviewHref(scope: { session_date: string; account_id?: string | null; practice_session_id?: string | null }): string {
  const params = new URLSearchParams();
  if (scope.account_id != null) params.set("account", scope.account_id);
  if (scope.practice_session_id != null) params.set("practice_session_id", scope.practice_session_id);
  return `/review/day/${scope.session_date}${params.size ? `?${params}` : ""}`;
}

test("Practice UX and Review Parity", async (t) => {
  t.beforeEach(() => {
    resetDailyReviewsForTests();
  });

  await t.test("second-pass review upsert works cleanly on same date+account with distinct practice_session_id", () => {
    const r1 = makeDailyReview({
      session_date: "2026-11-23",
      account_id: "acc-1",
      practice_session_id: "pass-1",
      recorded_at: "2026-11-23T10:00:00Z",
      lesson: "First pass lesson",
    });
    const upserted1 = upsertDailyReview(r1);
    assert.ok(upserted1);
    assert.strictEqual(upserted1.lesson, "First pass lesson");

    const r2 = makeDailyReview({
      session_date: "2026-11-23",
      account_id: "acc-1",
      practice_session_id: "pass-2",
      recorded_at: "2026-11-23T12:00:00Z",
      lesson: "Second pass lesson",
    });
    const upserted2 = upsertDailyReview(r2);
    assert.ok(upserted2);
    assert.strictEqual(upserted2.lesson, "Second pass lesson");
    assert.notStrictEqual(upserted1.id, upserted2.id);

    const r1Update = makeDailyReview({
      session_date: "2026-11-23",
      account_id: "acc-1",
      practice_session_id: "pass-1",
      recorded_at: "2026-11-23T10:00:00Z",
      lesson: "Updated first pass lesson",
    });
    const updated1 = upsertDailyReview(r1Update);
    assert.ok(updated1);
    assert.strictEqual(updated1.id, upserted1.id);
    assert.strictEqual(updated1.recorded_at, upserted1.recorded_at);
    assert.strictEqual(updated1.lesson, "Updated first pass lesson");
  });

  await t.test("valid vs invalid unlinked trade assignment targets", () => {
    const account: TradingAccount = {
      ...makeAccount({ id: "acc-1", name: "Test Practice Account", mode: "replay", environment: "practice", starting_balance_cents: 5_000_000, now: "2026-11-01T00:00:00Z" }),
      user_id: "user-1",
    };
    const session: PracticeSession = {
      id: "pass-1",
      user_id: "user-1",
      account_id: "acc-1",
      title: "Replay Test",
      market_date: "2026-11-23",
      cursor_time: "2026-11-23T10:00:00Z",
      playbook_id: null,
      playbook_version: null,
      plan_id: null,
      trade_ids: [],
      call_ids: [],
      review_id: null,
      lesson: "",
      status: "active",
      started_at: "2026-11-23T09:00:00Z",
      updated_at: "2026-11-23T09:00:00Z",
      completed_at: null,
    };
    const tradeMatching: TradeRecord = normalizeTrade({
      id: "t-1",
      user_id: "user-1",
      account_id: "acc-1",
      symbol: "MES",
      direction: "LONG",
      entry_time: "2026-11-23T09:30:00Z",
      exit_time: "2026-11-23T09:35:00Z",
      entry_price: 6000,
      exit_price: 6005,
      quantity: 1,
      is_sample: false,
    });
    const tradeDifferentAccount: TradeRecord = normalizeTrade({
      id: "t-2",
      user_id: "user-1",
      account_id: "acc-2",
      symbol: "MES",
      direction: "LONG",
      entry_time: "2026-11-23T09:30:00Z",
      exit_time: "2026-11-23T09:35:00Z",
      entry_price: 6000,
      exit_price: 6005,
      quantity: 1,
      is_sample: false,
    });

    const unlinked = unlinkedPracticeTrades(account, [session], [tradeMatching, tradeDifferentAccount]);
    assert.strictEqual(unlinked.length, 1);
    assert.strictEqual(unlinked[0].id, "t-1");
  });

  await t.test("pass review href resolution", () => {
    const scope = { session_date: "2026-11-23", account_id: "acc-1", practice_session_id: "pass-1" };
    const href = dayReviewHref(scope);
    assert.strictEqual(href, "/review/day/2026-11-23?account=acc-1&practice_session_id=pass-1");
  });
});
