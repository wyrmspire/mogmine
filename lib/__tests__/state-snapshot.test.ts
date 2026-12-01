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
