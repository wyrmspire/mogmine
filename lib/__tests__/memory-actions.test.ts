import test from "node:test";
import assert from "node:assert/strict";
import {
  archiveMemoryEntry, confirmMemory, confirmerLabel, createManualMemory, editMemory, groupMemories,
  basisLabel, lessonFromJournalEntry, needsOwnConfirmation, provenanceLabel, rejectMemory,
} from "../memory-actions.ts";
import { parseMemoryEntry, type MemoryEntry } from "../memory.ts";

const T0 = "2026-12-01T10:00:00.000Z";
const T1 = "2026-12-02T10:00:00.000Z";

function entry(over: Partial<MemoryEntry> = {}): MemoryEntry {
  return {
    id: "m1", user_id: "u1", kind: "lesson", title: "Wait for the retest", body: "Do not chase.", scope: { workspace: "trading" },
    status: "candidate", evidence: [{ type: "trades", id: "t1" }], provenance: { source: "agent", at: T0 }, version: 1,
    supersedes_id: null, confirmed_at: null, confirmed_by: null, review_after: null, tags: [], created_at: T0, updated_at: T0, ...over,
  };
}
const ok = <T,>(r: { ok: boolean; value?: T; message?: string }): T => { assert.ok(r.ok, r.message); return r.value as T; };

test("confirm stamps confirmed_by trader and confirmed_at, and the result is valid", () => {
  const next = ok(confirmMemory(entry(), T1));
  assert.equal(next.status, "confirmed");
  assert.equal(next.confirmed_by, "trader");
  assert.equal(next.confirmed_at, T1);
  assert.ok(parseMemoryEntry(next).ok);
});

test("trader can take over an agent confirmation; a trader confirmation is not re-confirmed", () => {
  const agentOwned = entry({ status: "confirmed", confirmed_at: T0, confirmed_by: "agent" });
  assert.ok(needsOwnConfirmation(agentOwned));
  assert.equal(confirmerLabel(agentOwned), "Confirmed by your agent");
  const mine = ok(confirmMemory(agentOwned, T1));
  assert.equal(confirmerLabel(mine), "Confirmed by you");
  assert.equal(needsOwnConfirmation(mine), false);
  assert.equal(confirmMemory(mine, T1).ok, false);
});

test("rejected, superseded and archived entries cannot be confirmed or edited", () => {
  for (const status of ["rejected", "superseded"] as const) {
    assert.equal(confirmMemory(entry({ status }), T1).ok, false);
    assert.equal(editMemory(entry({ status }), { title: "x" }, T1, "m2").ok, false);
  }
  assert.equal(confirmMemory(entry({ archived: true }), T1).ok, false);
});

test("reject keeps the record and works on candidate and confirmed", () => {
  assert.equal(ok(rejectMemory(entry(), T1)).status, "rejected");
  const confirmed = ok(confirmMemory(entry(), T1));
  const rejected = ok(rejectMemory(confirmed, T1));
  assert.equal(rejected.status, "rejected");
  assert.equal(rejectMemory(rejected, T1).ok, false);
});

test("edit creates a new version and supersedes the old entry", () => {
  const confirmed = ok(confirmMemory(entry(), T0));
  const { next, previous } = ok(editMemory(confirmed, { title: "Wait for the retest, always" }, T1, "m2"));
  assert.equal(next.id, "m2");
  assert.equal(next.version, 2);
  assert.equal(next.supersedes_id, "m1");
  assert.equal(next.status, "confirmed");
  assert.equal(next.confirmed_by, "trader");
  assert.equal(next.provenance.source, "trader");
  assert.equal(next.title, "Wait for the retest, always");
  assert.equal(next.body, confirmed.body);
  assert.deepEqual(next.evidence, confirmed.evidence);
  assert.equal(previous.status, "superseded");
  assert.equal(previous.id, "m1");
  assert.equal(editMemory(confirmed, { title: "x" }, T1, "m1").ok, false);
});

test("an edited candidate stays a candidate, with no confirmation fields", () => {
  const { next } = ok(editMemory(entry(), { body: "New body" }, T1, "m2"));
  assert.equal(next.status, "candidate");
  assert.equal(next.confirmed_at, null);
  assert.equal(next.confirmed_by, null);
});

test("invalid edits are refused, not truncated", () => {
  assert.equal(editMemory(entry(), { title: "" }, T1, "m2").ok, false);
  assert.equal(editMemory(entry(), { body: "x".repeat(10_001) }, T1, "m2").ok, false);
});

test("archive sets archived and refuses twice; a skewed clock cannot break updated_at", () => {
  const archived = ok(archiveMemoryEntry(entry(), "2026-01-01T00:00:00.000Z"));
  assert.equal(archived.archived, true);
  assert.equal(archived.updated_at, T0);
  assert.equal(archiveMemoryEntry(archived, T1).ok, false);
});

test("manual memory is confirmed by the trader with trader provenance", () => {
  const made = ok(createManualMemory({ kind: "preference", title: "No trades in first 5 min", body: "Wait." }, "u1", T1, "m9"));
  assert.equal(made.status, "confirmed");
  assert.equal(made.confirmed_by, "trader");
  assert.equal(made.provenance.source, "trader");
  assert.equal(provenanceLabel(made), "You · 2026-12-02");
  assert.equal(createManualMemory({ kind: "lesson", title: " ", body: "x" }, "u1", T1, "m9").ok, false);
});

test("grouping: status groups, kind and scope filters, archived hidden", () => {
  const list = [
    entry({ id: "a" }),
    entry({ id: "b", status: "confirmed", confirmed_at: T0, confirmed_by: "trader", kind: "strategy", scope: { account_id: "acc" } }),
    entry({ id: "c", status: "rejected" }),
    entry({ id: "d", archived: true }),
  ];
  const all = groupMemories(list);
  assert.deepEqual([all.review.length, all.confirmed.length, all.closed.length], [1, 1, 1]);
  assert.equal(groupMemories(list, { kind: "strategy" }).confirmed.length, 1);
  assert.equal(groupMemories(list, { kind: "strategy" }).review.length, 0);
  assert.equal(groupMemories(list, { scope: "account" }).confirmed.length, 1);
  assert.equal(groupMemories(list, { scope: "playbook" }).review.length, 0);
  assert.equal(provenanceLabel(list[0]), "Proposed by your agent · 2026-12-01");
});

test("trader confirmation and manual memories stamp basis trader", () => {
  assert.equal(ok(confirmMemory(entry(), T1)).confirmation_basis, "trader");
  assert.equal(basisLabel(ok(confirmMemory(entry(), T1))), "Basis: trader");
  const manual = ok(createManualMemory({ kind: "lesson", title: "t", body: "b" }, "u1", T1, "m9"));
  assert.equal(manual.confirmation_basis, "trader");
  const edited = ok(editMemory(manual, { body: "c" }, T1, "m10")).next;
  assert.equal(edited.confirmation_basis, "trader");
  assert.equal(parseMemoryEntry({ ...entry(), confirmation_basis: "robot" }).ok, false);
  assert.equal(ok(parseMemoryEntry({ ...entry(), confirmation_basis: "trader" })).confirmation_basis, null, "a candidate carries no basis");
});

test("agent-confirmed entries outside the tiers group as needs review without being changed", () => {
  const stray = entry({ kind: "preference", status: "confirmed", confirmed_at: T0, confirmed_by: "agent" });
  const groups = groupMemories([stray, entry({ id: "m2", kind: "procedure", status: "confirmed", confirmed_at: T0, confirmed_by: "agent", confirmation_basis: "verified_procedure" })]);
  assert.deepEqual(groups.review.map((e) => e.id), ["m1"]);
  assert.deepEqual(groups.confirmed.map((e) => e.id), ["m2"]);
  assert.equal(stray.status, "confirmed");
});

test("Keep as lesson: a trader candidate lesson with the journal entry as evidence", () => {
  const lesson = ok(lessonFromJournalEntry({ id: "j1", title: "Chased the open", body: "Waited too long.\nMore." }, "u1", T1, "m5"));
  assert.equal(lesson.kind, "lesson");
  assert.equal(lesson.status, "candidate");
  assert.equal(lesson.provenance.source, "trader");
  assert.deepEqual(lesson.evidence, [{ type: "journal_entries", id: "j1" }]);
  assert.equal(lesson.title, "Chased the open");
  assert.equal(ok(lessonFromJournalEntry({ id: "j2", body: "First line\nrest" }, "u1", T1, "m6")).title, "First line");
});

test("Keep as lesson: the entry links ride along as evidence, after the journal link", () => {
  const lesson = ok(lessonFromJournalEntry({
    id: "j3", body: "Body", refs: [
      { type: "trades", id: "t1" }, { type: "playbooks", id: "p1" },
      { type: "journal_entries", id: "j3" }, { type: "trades", id: "t1" },
    ],
  }, "u1", T1, "m7"));
  assert.deepEqual(lesson.evidence, [
    { type: "journal_entries", id: "j3" }, { type: "trades", id: "t1" }, { type: "playbooks", id: "p1" },
  ]);
});

test("Keep as lesson: a full 50-link entry is capped at the evidence limit, not refused", () => {
  const refs = Array.from({ length: 50 }, (_, i) => ({ type: "trades" as const, id: `t${i}` }));
  const lesson = ok(lessonFromJournalEntry({ id: "j4", body: "Body", refs }, "u1", T1, "m8"));
  assert.equal(lesson.evidence.length, 50);
  assert.deepEqual(lesson.evidence[0], { type: "journal_entries", id: "j4" });
});
