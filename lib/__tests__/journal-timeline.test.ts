import test from "node:test";
import assert from "node:assert/strict";
import { buildJournalTimeline } from "../journal-timeline.ts";

test("orders by activity while preserving historical time and scope", () => {
  const result = buildJournalTimeline({
    practiceSessions: [{ id: "pass", user_id: "u", account_id: "practice-account", market_date: "2026-10-14", title: "Replay", status: "completed", cursor_time: "2026-10-14T14:18:00.000Z", started_at: "2026-11-29T15:00:00.000Z", updated_at: "2026-11-29T16:00:00.000Z", completed_at: "2026-11-29T16:00:00.000Z", playbook_id: null, playbook_version: null, plan_id: null, trade_ids: [], call_ids: [], review_id: null, lesson: "" }],
    reviews: [{ id: "review", user_id: "u", session_date: "2026-11-28", account_id: "live", practice_session_id: null, trade_ids: [], plan_ids: [], points: [], lesson: "Keep stops", status: "done", recorded_at: "2026-11-29T17:00:00.000Z" }],
  });
  assert.deepEqual(result.map((item) => item.record_id), ["review", "pass"]);
  assert.equal(result[1].market_at, "2026-10-14T14:18:00.000Z");
  assert.equal(result[1].workspace, "practice");
  assert.equal(result[0].account_id, "live");
});

test("references records without financial aggregation", () => {
  const [item] = buildJournalTimeline({ trades: [{ id: "t", user_id: "u", account_id: "a", symbol: "MES", direction: "LONG", status: "closed", entry_time: "2026-11-28T15:00:00.000Z", exit_time: "2026-11-28T16:00:00.000Z" } as never] });
  assert.equal(item.kind, "trade");
  assert.equal(Object.prototype.hasOwnProperty.call(item, "pnl"), false);
});
