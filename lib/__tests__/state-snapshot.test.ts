import test from "node:test";
import assert from "node:assert/strict";
import { buildMogMineStateSnapshot } from "../state-snapshot.ts";

const nowMs = Date.parse("2026-12-01T15:00:00Z");

test("state snapshot separates Trading, Practice, Lab, plans, and reviews", () => {
  const snapshot = buildMogMineStateSnapshot({
    owner_user_id: "owner-a", email: "a@example.test", nowMs,
    accounts: [
      { id: "trading", environment: "trading", r_size_cents: 12_500 },
      { id: "practice", environment: "practice", r_size_cents: 5_000 },
    ],
    prefs: { riskBudgetUsd: 300, writeAccountByWorkspace: { trading: "trading" }, vwapAnchor: "rth", vwapBands: "1sd", ema200: true, levelLabels: "tap", timeZone: "America/Chicago" },
    trades: [
      { id: "t1", account_id: "trading", status: "closed", review_status: "new", quick_tags: [], entry_time: "2026-12-01T14:00:00Z", pnl_cents: 2_500 },
      { id: "t2", account_id: "practice", practice_session_id: "pass-1", status: "closed", review_status: "reviewed", quick_tags: ["Clean"], entry_time: "2026-12-01T14:30:00Z", pnl_cents: 9_999 },
    ],
    plans: [{ id: "plan-1", session_date: "2026-12-01", account_id: "trading" }],
    reviews: [{ id: "review-1", session_date: "2026-12-01", status: "draft" }],
    practice_sessions: [{ id: "pass-1", status: "active", updated_at: "2026-12-01T14:45:00Z", trade_ids: ["t2"] }],
    lab_projects: [{ status: "exploring", updated_at: "2026-12-01T14:50:00Z", pinned_run_ids: ["run-1"] }],
  });
  assert.equal(snapshot.identity.fingerprint, "owner-10fea36e");
  assert.deepEqual(snapshot.today.trading.value, { trades: 1, open_trades: 0, pnl_cents: 2_500 });
  assert.deepEqual(snapshot.today.practice.value, { passes_touched: 1, linked_trades: 1 });
  assert.equal(snapshot.today.lab.value?.runs, null);
  assert.match(snapshot.today.lab.unavailable_fields?.runs ?? "", /device/);
  assert.equal(snapshot.settings.effective_fixed_r_cents, 12_500);
  assert.equal(snapshot.settings.r_source, "account");
});

test("partial inputs produce unavailable sections instead of total failure", () => {
  const snapshot = buildMogMineStateSnapshot({ owner_user_id: "owner-a", nowMs, accounts: [] });
  assert.equal(snapshot.today.trading.availability, "unavailable");
  assert.match(snapshot.today.trading.reason ?? "", /trades/);
  assert.equal(snapshot.today.practice.availability, "unavailable");
  assert.equal(snapshot.data_health.archive.availability, "unavailable");
  assert.equal(snapshot.loose_ends.unreviewed_trades, null);
});

test("snapshot identity contains only the authenticated owner and current key", () => {
  const snapshot = buildMogMineStateSnapshot({ owner_user_id: "owner-a", email: "a@example.test", key: { token_id: "key-a", scopes: ["read"] }, nowMs });
  assert.equal(snapshot.identity.owner_user_id, "owner-a");
  assert.deepEqual(snapshot.identity.key, { token_id: "key-a", scopes: ["read"] });
  assert.equal(JSON.stringify(snapshot).includes("owner-b"), false);
});

test("two clocks: evening Globex keeps the activity day and the session date apart (docs/35 §3)", () => {
  // 2026-12-02T00:30Z is Tuesday 18:30 in Chicago: activity day is still 2026-12-01, but the market
  // session rolled at 17:00 CT, so the session date is already 2026-12-02.
  const evening = Date.parse("2026-12-02T00:30:00Z");
  const snapshot = buildMogMineStateSnapshot({
    owner_user_id: "owner-a", nowMs: evening,
    accounts: [
      { id: "trading", environment: "trading" },
      { id: "practice", environment: "practice" },
    ],
    trades: [
      // Entered 18:00 CT: belongs to the Dec 2 session, so it counts as today's trading performance.
      { id: "eve", account_id: "trading", status: "closed", entry_time: "2026-12-02T00:00:00Z", pnl_cents: 1_000 },
      // Entered 10:00 CT: the Dec 1 session. Its activity day is also Dec 1, but performance is grouped
      // by session, so it is not part of today's trading counts.
      { id: "day", account_id: "trading", status: "closed", entry_time: "2026-12-01T16:00:00Z", pnl_cents: 2_000 },
      // A Practice rep worked on Dec 1 (recorded then) against an October replay day: a rep for the
      // activity day, never for its market day.
      { id: "rep", account_id: "practice", practice_session_id: "pass-1", status: "closed", entry_time: "2026-10-14T14:00:00Z", recorded_at: "2026-12-01T15:00:00Z", pnl_cents: null },
    ],
    plans: [{ id: "plan-1", session_date: "2026-12-02", account_id: "trading" }],
    reviews: [{ id: "review-1", session_date: "2026-12-02", status: "draft" }],
    practice_sessions: [
      { id: "pass-1", status: "active", updated_at: "2026-12-02T00:15:00Z", trade_ids: ["rep"] },
      { id: "pass-2", status: "active", updated_at: "2026-12-01T23:30:00Z" },
      // Updated after Chicago midnight: the next activity day, even though it is the same session.
      { id: "pass-3", status: "active", updated_at: "2026-12-02T06:00:00Z" },
    ],
    lab_projects: [
      { status: "exploring", updated_at: "2026-12-01T20:00:00Z" },
      { status: "exploring", updated_at: "2026-12-02T06:00:00Z" },
    ],
  });
  assert.equal(snapshot.today.activity_date, "2026-12-01");
  assert.equal(snapshot.today.ct_session_date, "2026-12-02");
  assert.deepEqual(snapshot.today.clocks, { trading: "session", plans: "session", reviews: "session", practice: "activity", lab: "activity" });
  assert.deepEqual(snapshot.today.trading.value, { trades: 1, open_trades: 0, pnl_cents: 1_000 });
  assert.deepEqual(snapshot.today.plans.value, { trading: 1, practice: 0 });
  assert.deepEqual(snapshot.today.reviews.value, { trading: 1, practice: 0, completed: 0 });
  assert.deepEqual(snapshot.today.practice.value, { passes_touched: 2, linked_trades: 1 });
  assert.equal(snapshot.today.lab.value?.projects_touched, 1);
});
