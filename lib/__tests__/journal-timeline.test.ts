import test from "node:test";
import assert from "node:assert/strict";
import { buildJournalTimeline, filterJournalTimeline } from "../journal-timeline.ts";

const acct = (id: string, environment: "trading" | "practice") => ({ id, environment, mode: environment === "practice" ? "replay" : "live" }) as never;
const accounts = [acct("live", "trading"), acct("sim", "practice")];
const pass = { id: "pass", user_id: "u", account_id: "sim", market_date: "2026-10-14", title: "Replay", status: "completed", cursor_time: "2026-10-14T14:18:00.000Z", started_at: "2026-12-01T15:00:00.000Z", updated_at: "2026-12-01T16:00:00.000Z", completed_at: "2026-12-01T16:00:00.000Z", playbook_id: null, playbook_version: null, plan_id: null, trade_ids: ["t-replay"], call_ids: [], review_id: null, lesson: "" } as never;
const trade = (over: object) => ({ id: "t", user_id: "u", account_id: "live", symbol: "MES", direction: "LONG", status: "closed", entry_time: "2026-11-28T15:00:00.000Z", exit_time: "2026-11-28T16:00:00.000Z", ...over }) as never;
const entry = (over: object) => ({ id: "e", user_id: "u", kind: "reflection", body: "Waited for the retest\nand it paid.", recorded_at: "2026-11-30T12:00:00.000Z", workspace: "trading", refs: [], attachment_ids: [], tags: [], created_at: "x", updated_at: "x", ...over }) as never;

test("an October replay done in December sorts and appears in December, market time kept separately", () => {
  const result = buildJournalTimeline({ accounts, practiceSessions: [pass], trades: [
    trade({ id: "t-replay", account_id: "sim", practice_session_id: "pass", entry_time: "2026-10-14T14:00:00.000Z", exit_time: "2026-10-14T14:18:00.000Z" }), trade({})] });
  assert.deepEqual(result.map((i) => i.record_id), ["pass", "t-replay", "t"]);
  const replay = result.find((i) => i.record_id === "t-replay")!;
  assert.equal(replay.activity_at, "2026-12-01T15:00:00.000Z"); // the pass's started_at
  assert.equal(replay.market_at, "2026-10-14T14:18:00.000Z");
  assert.equal(replay.workspace, "practice");
});

test("membership comes from account classification; unknown or unassigned accounts are unassigned", () => {
  const result = buildJournalTimeline({ accounts, trades: [trade({ id: "a" }), trade({ id: "b", account_id: "sim" }), trade({ id: "c", account_id: "ghost" }), trade({ id: "d", account_id: null })] });
  const ws = Object.fromEntries(result.map((i) => [i.record_id, i.workspace]));
  assert.deepEqual(ws, { a: "trading", b: "practice", c: "unassigned", d: "unassigned" });
  assert.equal(buildJournalTimeline({ trades: [trade({})] })[0].workspace, "unassigned");
});

test("plans and reviews are classified by account, not by pass presence", () => {
  const plan = { id: "p", account_id: "sim", practice_session_id: null, session_date: "2026-11-20", created_at: "2026-11-20T10:00:00.000Z", updated_at: "2026-11-25T10:00:00.000Z", name: "" } as never;
  const review = { id: "r", account_id: "live", practice_session_id: "pass", session_date: "2026-11-28", recorded_at: "2026-11-29T17:00:00.000Z", lesson: "Keep stops", status: "done" } as never;
  const result = buildJournalTimeline({ accounts, plans: [plan], reviews: [review] });
  assert.equal(result.find((i) => i.kind === "plan")!.workspace, "practice");
  assert.equal(result.find((i) => i.kind === "plan")!.activity_at, "2026-11-20T10:00:00.000Z");
  assert.equal(result.find((i) => i.kind === "daily-review")!.workspace, "trading");
});

test("entries join the timeline at recorded_at with excerpt, links, attachments and agent badge; archived are left out", () => {
  const agent = entry({ id: "e2", kind: "check_in", body: "", check_in: { mood: 4 }, workspace: "practice", recorded_at: "2026-12-01T09:00:00.000Z",
    refs: [{ type: "trades", id: "t" }], attachment_ids: ["a0a0a0a0-a0a0-4a0a-8a0a-a0a0a0a0a0a0"], created_by: { actor: "agent", token_prefix: "mm_abc", at: "2026-12-01T09:00:00.000Z" } });
  const result = buildJournalTimeline({ accounts, trades: [trade({})], entries: [entry({}), agent, entry({ id: "gone", archived: true })] });
  assert.deepEqual(result.map((i) => i.record_id), ["e2", "e", "t"]);
  assert.equal(result[0].entry?.agent_written, true);
  assert.equal(result[0].entry?.links, 1);
  assert.equal(result[0].entry?.attachments, 1);
  assert.deepEqual(result[0].entry?.attachment_ids, ["a0a0a0a0-a0a0-4a0a-8a0a-a0a0a0a0a0a0"]); // legacy ids ride along for the timeline's fallback read
  assert.equal(result[1].entry?.excerpt, "Waited for the retest and it paid.");
  assert.equal(result[1].entry?.agent_written, false);
  assert.equal(result[1].href, "/journal#entry-e");
});

test("each item links to its canonical record", () => {
  const result = buildJournalTimeline({ accounts, trades: [trade({})], practiceSessions: [pass],
    reviews: [{ id: "r", account_id: "live", session_date: "2026-11-28", recorded_at: "2026-11-29T17:00:00.000Z", status: "done", lesson: "" } as never],
    plans: [{ id: "p", account_id: "live", session_date: "2026-11-27", created_at: "2026-11-27T10:00:00.000Z" } as never] });
  const href = Object.fromEntries(result.map((i) => [i.kind, i.href]));
  assert.deepEqual(href, { trade: "/trades/t", "practice-session": "/practice", "daily-review": "/review/day/2026-11-28", plan: "/review/day/2026-11-27#plan-p" });
});

test("filters by workspace and entry kind", () => {
  const items = buildJournalTimeline({ accounts, trades: [trade({})], entries: [entry({}), entry({ id: "n", kind: "note", workspace: "lab" })] });
  assert.deepEqual(filterJournalTimeline(items, { workspace: "lab" }).map((i) => i.record_id), ["n"]);
  assert.deepEqual(filterJournalTimeline(items, { entryKind: "reflection" }).map((i) => i.record_id), ["e"]);
  assert.equal(filterJournalTimeline(items, {}).length, 3);
});

test("references records without financial aggregation", () => {
  const [item] = buildJournalTimeline({ accounts, trades: [trade({})] });
  assert.equal(Object.prototype.hasOwnProperty.call(item, "pnl"), false);
});
