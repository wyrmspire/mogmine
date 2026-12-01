import test from "node:test";
import assert from "node:assert/strict";
import {
  archiveMemoryEntry, confirmMemory, confirmerLabel, createManualMemory, editMemory, groupMemories,
  needsOwnConfirmation, provenanceLabel, rejectMemory,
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
    entry({ id: "b", status: "confirmed", confirmed_at: T0, confirmed_by: "agent", kind: "strategy", scope: { account_id: "acc" } }),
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
