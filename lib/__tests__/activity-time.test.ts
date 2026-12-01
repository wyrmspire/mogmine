import assert from "node:assert/strict";
import { test } from "node:test";
import { makeAccount } from "../accounts.ts";
import { chicagoDate, passOfTrade, tradeActivityAt, tradeActivityDay } from "../activity-time.ts";
import { weekEvidence } from "../development-progress.ts";
import { buildJournalTimeline } from "../journal-timeline.ts";
import { normalizeTrade } from "../trades.ts";

const base = { name: "A", starting_balance_cents: 5_000_000, now: "2026-11-01T00:00:00.000Z" };
const prac = makeAccount({ ...base, id: "prac", environment: "practice" });
const pass = { id: "p1", account_id: "prac", market_date: "2024-03-04", title: "Replay", status: "active", cursor_time: "2024-03-04T15:00:00.000Z",
  started_at: "2026-12-02T16:00:00.000Z", updated_at: "2026-12-04T16:00:00.000Z", trade_ids: ["t"], call_ids: [] } as never;
const trade = (over: object = {}) => ({ id: "t", user_id: "u", account_id: "prac", symbol: "MES", direction: "LONG", status: "closed",
  entry_time: "2024-03-04T15:00:00.000Z", exit_time: "2024-03-04T15:30:00.000Z", practice_session_id: "p1", ...over }) as never;

test("fallback order: recorded_at, then the linked pass's started_at, then exit_time, then entry_time", () => {
  assert.equal(tradeActivityAt(trade({ recorded_at: "2026-12-03T10:00:00Z" }), [pass]), "2026-12-03T10:00:00.000Z");
  assert.equal(tradeActivityAt(trade(), [pass]), "2026-12-02T16:00:00.000Z");
  assert.equal(tradeActivityAt(trade({ practice_session_id: undefined }), [pass]), "2026-12-02T16:00:00.000Z"); // by trade_ids
  assert.equal(tradeActivityAt(trade({ practice_session_id: "ghost" }), [pass]), "2024-03-04T15:30:00.000Z");
  assert.equal(tradeActivityAt(trade({ practice_session_id: undefined, id: "other", exit_time: null }), [pass]), "2024-03-04T15:00:00.000Z");
  assert.equal(tradeActivityAt(trade({ recorded_at: "garbage" }), []), "2024-03-04T15:30:00.000Z");
  assert.ok(passOfTrade({ id: "x", practice_session_id: "p1" }, [pass]));
  assert.equal(chicagoDate("2026-12-01T05:30:00Z"), "2026-11-30");
  assert.equal(tradeActivityDay(trade({ recorded_at: "2026-12-03T03:00:00Z" })), "2026-12-02");
});

test("the same Practice trade lands on the same day in the journal timeline and development evidence", () => {
  for (const t of [trade(), trade({ recorded_at: "2026-12-03T18:00:00.000Z" })]) {
    const item = buildJournalTimeline({ accounts: [prac], practiceSessions: [pass], trades: [t] }).find((i) => i.kind === "trade")!;
    const evidence = weekEvidence("2026-W49", { trades: [t], accounts: [prac], reviews: [], drills: [], passes: [pass], plans: [] });
    const day = evidence.find((d) => d.practiceTrades.length > 0)!;
    assert.equal(chicagoDate(item.activity_at), day.date);
  }
});

test("recorded_at survives normalizeTrade and is dropped when invalid", () => {
  const raw = { id: "t", symbol: "MES", direction: "LONG", entry_time: "2026-12-01T15:00:00Z", exit_time: null, entry_price: 1, exit_price: null, status: "open" } as const;
  assert.equal(normalizeTrade({ ...raw, recorded_at: "2026-12-02T10:00:00Z" } as never).recorded_at, "2026-12-02T10:00:00.000Z");
  assert.equal("recorded_at" in normalizeTrade({ ...raw, recorded_at: "nope" } as never), false);
});
