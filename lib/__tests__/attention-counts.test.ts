import test from "node:test";
import assert from "node:assert/strict";
import {
  archiveWarningSignals,
  computeAttentionCounts,
  sumAttentionCounts,
  type AttentionMemoryInput,
  type AttentionPlanInput,
  type AttentionReviewInput,
  type AttentionTradeInput,
} from "../attention-counts.ts";
import { buildMogMineStateSnapshot } from "../state-snapshot.ts";

// Wednesday 2026-12-03 is the current session for every fixture below.
const TODAY = "2026-12-03";
const ref = { type: "trades" as const, id: "t-evidence" };

const candidate = (over: Partial<AttentionMemoryInput> = {}): AttentionMemoryInput => ({
  status: "candidate", kind: "observation", evidence: [], confirmed_by: null, ...over,
});
const trade = (over: Partial<AttentionTradeInput> = {}): AttentionTradeInput => ({
  entry_time: "2026-12-01T15:00:00Z", account_id: "acct-real", practice_session_id: null, playbook_id: "pb-1", is_sample: false, ...over,
});
const plan = (over: Partial<AttentionPlanInput> = {}): AttentionPlanInput => ({
  session_date: "2026-12-01", account_id: "acct-real", practice_session_id: null, archived: false, ...over,
});
const review = (over: Partial<AttentionReviewInput> = {}): AttentionReviewInput => ({
  session_date: "2026-12-01", account_id: "acct-real", practice_session_id: null, ...over,
});

test("memory candidates: the standing case — six unconfirmed candidates count six", () => {
  const counts = computeAttentionCounts({
    currentSessionDate: TODAY,
    memories: [candidate(), candidate(), candidate(), candidate(), candidate(), candidate()],
  });
  assert.equal(counts.memory_candidates, 6);
});

test("memory candidates: confirmed, superseded, rejected and archived entries do not wait", () => {
  const counts = computeAttentionCounts({
    currentSessionDate: TODAY,
    memories: [
      candidate(),
      candidate({ status: "confirmed", confirmed_by: "trader" }),
      candidate({ status: "superseded" }),
      candidate({ status: "rejected" }),
      candidate({ archived: true }),
    ],
  });
  assert.equal(counts.memory_candidates, 1);
});

test("memory candidates: an agent confirmation outside its tier reads as a candidate and counts", () => {
  const counts = computeAttentionCounts({
    currentSessionDate: TODAY,
    memories: [
      // Strategy is trader-only territory: an agent confirmation there is not a confirmation.
      candidate({ status: "confirmed", kind: "strategy", confirmed_by: "agent", evidence: [ref] }),
      // A procedure with evidence is inside the agent tier: stays confirmed, does not count.
      candidate({ status: "confirmed", kind: "procedure", confirmed_by: "agent", evidence: [ref] }),
    ],
  });
  assert.equal(counts.memory_candidates, 1);
});

test("unreviewed trades: a past-session trade with no daily review counts", () => {
  const counts = computeAttentionCounts({ currentSessionDate: TODAY, trades: [trade()], dailyReviews: [] });
  assert.equal(counts.unreviewed_trades, 1);
});

test("unreviewed trades: a whole-day review covers every account that day", () => {
  const counts = computeAttentionCounts({
    currentSessionDate: TODAY,
    trades: [trade(), trade({ account_id: "acct-other" })],
    dailyReviews: [review({ account_id: null })],
  });
  assert.equal(counts.unreviewed_trades, 0);
});

test("unreviewed trades: an account review covers its own account only", () => {
  const counts = computeAttentionCounts({
    currentSessionDate: TODAY,
    trades: [trade(), trade({ account_id: "acct-other" })],
    dailyReviews: [review()],
  });
  assert.equal(counts.unreviewed_trades, 1);
});

test("unreviewed trades: a draft review still covers — existence, not completion", () => {
  // DailyReview status is not an input to coverage: a started review means the day is being worked.
  const counts = computeAttentionCounts({ currentSessionDate: TODAY, trades: [trade()], dailyReviews: [review()] });
  assert.equal(counts.unreviewed_trades, 0);
});

test("unreviewed trades: a practice review covers only its own practice scope", () => {
  const counts = computeAttentionCounts({
    currentSessionDate: TODAY,
    trades: [
      trade({ practice_session_id: "pass-1" }),
      trade({ practice_session_id: "pass-2" }),
      trade(),
    ],
    dailyReviews: [review({ practice_session_id: "pass-1" })],
  });
  assert.equal(counts.unreviewed_trades, 2);
});

test("unreviewed trades: the current session is in progress, not waiting; samples stay out", () => {
  const counts = computeAttentionCounts({
    currentSessionDate: TODAY,
    trades: [
      trade({ entry_time: "2026-12-03T15:00:00Z" }),
      trade({ is_sample: true }),
      // Monday 18:30 CT is Tuesday's session by the 18:00 ET rollover: still past, still counts.
      trade({ entry_time: "2026-12-02T00:30:00Z" }),
    ],
    dailyReviews: [],
  });
  assert.equal(counts.unreviewed_trades, 1);
  const withSamples = computeAttentionCounts({
    currentSessionDate: TODAY,
    trades: [trade({ is_sample: true })],
    dailyReviews: [],
    includeSamples: true,
  });
  assert.equal(withSamples.unreviewed_trades, 1);
});

test("unreviewed plans: past, uncovered and unarchived plans count; covered, current and archived do not", () => {
  const counts = computeAttentionCounts({
    currentSessionDate: TODAY,
    plans: [
      plan(),
      plan({ session_date: "2026-12-02" }),
      plan({ session_date: "2026-12-03" }),
      plan({ session_date: "2026-11-30", archived: true }),
      plan({ session_date: "2026-12-04" }),
    ],
    dailyReviews: [review({ session_date: "2026-12-02" })],
  });
  assert.equal(counts.unreviewed_plans, 1);
});

test("unreviewed plans: a whole-day review covers a plan; another account's review does not", () => {
  const wholeDay = computeAttentionCounts({
    currentSessionDate: TODAY,
    plans: [plan()],
    dailyReviews: [review({ account_id: null })],
  });
  assert.equal(wholeDay.unreviewed_plans, 0);
  const otherAccount = computeAttentionCounts({
    currentSessionDate: TODAY,
    plans: [plan()],
    dailyReviews: [review({ account_id: "acct-other" })],
  });
  assert.equal(otherAccount.unreviewed_plans, 1);
});

test("untagged trades: no playbook counts at any date; assigned and sample trades do not", () => {
  const counts = computeAttentionCounts({
    currentSessionDate: TODAY,
    trades: [
      trade({ playbook_id: null }),
      trade({ playbook_id: null, entry_time: "2026-12-03T15:00:00Z" }),
      trade({ playbook_id: "pb-9" }),
      trade({ playbook_id: null, is_sample: true }),
    ],
    dailyReviews: [],
  });
  assert.equal(counts.untagged_trades, 2);
});

test("unavailable collections produce null counts, and the total sums what is available", () => {
  const counts = computeAttentionCounts({ currentSessionDate: TODAY, memories: [candidate(), candidate()], systemWarnings: 2 });
  assert.equal(counts.memory_candidates, 2);
  assert.equal(counts.unreviewed_trades, null);
  assert.equal(counts.unreviewed_plans, null);
  assert.equal(counts.untagged_trades, null);
  assert.equal(counts.system_warnings, 2);
  assert.equal(counts.total, 4);

  const nothing = computeAttentionCounts({ currentSessionDate: TODAY });
  assert.equal(nothing.total, null);
});

test("sumAttentionCounts aggregates only when every part is known", () => {
  assert.equal(sumAttentionCounts(1, 2, 3), 6);
  assert.equal(sumAttentionCounts(1, null, 3), null);
  assert.equal(sumAttentionCounts(), 0);
});

test("archiveWarningSignals: one signal per distinct problem, none for a healthy or unknown archive", () => {
  assert.deepEqual(archiveWarningSignals(null), []);
  assert.deepEqual(archiveWarningSignals({ state: "healthy", missingRecentSessions: 0, lastJob: { status: "success" } }), []);
  assert.deepEqual(archiveWarningSignals({ state: "attention", missingRecentSessions: 3, lastJob: { status: "success" } }), ["archive_sessions_missing"]);
  assert.deepEqual(
    archiveWarningSignals({ state: "failed_job", missingRecentSessions: 2, lastJob: { status: "failed" } }),
    ["archive_job_failed", "archive_sessions_missing"],
  );
  assert.deepEqual(archiveWarningSignals({ state: "no_archive_job", missingRecentSessions: 0, lastJob: null }), ["archive_no_job_recorded"]);
});

test("state snapshot carries the attention counts (six standing candidates)", () => {
  const snapshot = buildMogMineStateSnapshot({
    owner_user_id: "owner-a",
    nowMs: Date.parse("2026-12-03T15:00:00Z"),
    memories: [candidate(), candidate(), candidate(), candidate(), candidate(), candidate()],
    attention_warnings: 1,
  });
  assert.equal(snapshot.attention.memory_candidates, 6);
  assert.equal(snapshot.attention.system_warnings, 1);
  assert.equal(snapshot.attention.unreviewed_trades, null);
});

test("state snapshot attention counts agree with the pure module on the same records", () => {
  const trades = [trade(), trade({ playbook_id: null })];
  const snapshot = buildMogMineStateSnapshot({
    owner_user_id: "owner-a",
    nowMs: Date.parse("2026-12-03T15:00:00Z"),
    accounts: [{ id: "acct-real" }],
    trades: [
      { id: "t1", account_id: "acct-real", status: "closed", entry_time: "2026-12-01T15:00:00Z", playbook_id: "pb-1", is_sample: false },
      { id: "t2", account_id: "acct-real", status: "closed", entry_time: "2026-12-01T16:00:00Z", playbook_id: null, is_sample: false },
    ],
    plans: [{ id: "p1", session_date: "2026-12-01", account_id: "acct-real" }],
    reviews: [],
  });
  const direct = computeAttentionCounts({ currentSessionDate: "2026-12-02", trades, plans: [plan()], dailyReviews: [] });
  // The snapshot's clock: 15:00Z on Dec 3 is the Dec 3 session (10:00 ET), so past = before Dec 3.
  assert.equal(snapshot.attention.unreviewed_trades, 2);
  assert.equal(snapshot.attention.untagged_trades, 1);
  assert.equal(snapshot.attention.unreviewed_plans, 1);
  assert.equal(direct.unreviewed_trades, 2);
});
