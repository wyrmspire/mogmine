import test from "node:test";
import assert from "node:assert/strict";
import { addDrillAnswer, getDrillsState, resetDrillsForTests, restoreDrills, sanitizeDrillRecord, sanitizeDrills, sanitizeDrillsBackup } from "../drills-store.ts";
import type { DrillRecord } from "../drills.ts";
import { buildBackup, parseBackupFile } from "../store.ts";
import { demoTrades } from "../fixtures.ts";

const record = (id: string, at: string, over: Partial<DrillRecord> = {}): DrillRecord => ({
  id, user_id: "demo-owner", trade_id: "t1", kind: "take_it", answer: "take", answered_at: at, hidden: ["bars_after_entry"], ...over,
});

test("CD-2b: records are sanitized, owner-stamped (Invariant 7), deduped by id and kept oldest first", () => {
  assert.equal(sanitizeDrillRecord({ ...record("a", "2026-11-20T10:00:00Z"), answer: "maybe" }), null);
  assert.equal(sanitizeDrillRecord({ ...record("a", "2026-11-20T10:00:00Z"), kind: "guess" }), null);
  assert.equal(sanitizeDrillRecord({ ...record("a", "not a date") }), null);
  assert.equal(sanitizeDrillRecord({ ...record("a", "2026-11-20T10:00:00Z"), user_id: "" })?.user_id, "demo-owner");
  const list = sanitizeDrills([record("b", "2026-11-21T10:00:00Z"), record("a", "2026-11-20T10:00:00Z"), record("a", "2026-11-22T10:00:00Z", { answer: "pass" })]);
  assert.deepEqual(list.map((r) => [r.id, r.answer]), [["a", "take"], ["b", "take"]]);
  assert.equal(sanitizeDrillsBackup(undefined), null);
  assert.equal(sanitizeDrillsBackup([]), null);
});

test("CD-2b: every answer is appended, even for the same trade", () => {
  resetDrillsForTests();
  addDrillAnswer({ trade_id: "t1", kind: "take_it", answer: "take", hidden: ["bars_after_entry"], answered_at: "2026-11-20T10:00:00Z" });
  addDrillAnswer({ trade_id: "t1", kind: "take_it", answer: "pass", hidden: ["bars_after_entry"] });
  const records = getDrillsState().records;
  assert.equal(records.length, 2);
  assert.equal(records[0].answered_at, "2026-11-20T10:00:00.000Z");
  assert.ok(Number.isFinite(Date.parse(records[1].answered_at)));
  assert.notEqual(records[0].id, records[1].id);
  assert.equal(addDrillAnswer({ trade_id: "", kind: "take_it", answer: "take", hidden: [] }), null);
  resetDrillsForTests();
});

test("CD-2b: restoring merges by id, so an older backup never erases newer answers", () => {
  resetDrillsForTests();
  restoreDrills([record("old", "2026-11-18T10:00:00Z")]);
  restoreDrills([record("new", "2026-11-21T10:00:00Z"), record("old", "2026-11-18T10:00:00Z")]);
  restoreDrills([record("old", "2026-11-18T10:00:00Z")]);
  assert.deepEqual(getDrillsState().records.map((r) => r.id), ["old", "new"]);
  restoreDrills(undefined);
  assert.equal(getDrillsState().records.length, 2);
  resetDrillsForTests();
});

test("CD-2b: drill answers round-trip through the journal backup; older backups carry none", () => {
  const drills = [record("a", "2026-11-20T10:00:00Z")];
  const parsed = parseBackupFile(JSON.stringify(buildBackup([], undefined, undefined, undefined, undefined, undefined, undefined, drills)));
  assert.equal(parsed.ok, true);
  if (parsed.ok) assert.deepEqual(parsed.drills, [{ ...drills[0], answered_at: "2026-11-20T10:00:00.000Z" }]);
  const olderBackup = buildBackup(demoTrades.slice(0, 1));
  assert.equal("drills" in olderBackup, false);
  const older = parseBackupFile(JSON.stringify(olderBackup));
  assert.equal(older.ok, true);
  if (older.ok) assert.equal(older.drills, undefined);
});

test("CD-2b: an answer saves its playbook, version, rule and question; older answers load without them", () => {
  resetDrillsForTests();
  const saved = addDrillAnswer({
    trade_id: "t1", kind: "take_it", answer: "take", hidden: ["bars_after_entry"],
    answered_at: "2026-11-20T10:00:00Z",
    playbook_id: "orb-reclaim", playbook_version: 3, rule_id: "hard-stop", question: "Take it?",
  });
  assert.ok(saved);
  assert.equal(saved.playbook_id, "orb-reclaim");
  assert.equal(saved.playbook_version, 3);
  assert.equal(saved.rule_id, "hard-stop");
  assert.equal(saved.question, "Take it?");
  // The context survives a sanitize round-trip (storage / backup / sync all pass through it).
  assert.deepEqual(sanitizeDrillRecord(JSON.parse(JSON.stringify(saved))), saved);
  // An answer saved before the context existed loads unchanged, with no context fields gained.
  const older = sanitizeDrillRecord(record("old", "2026-11-19T10:00:00Z"));
  assert.ok(older);
  assert.equal("playbook_id" in older, false);
  assert.equal("playbook_version" in older, false);
  assert.equal("rule_id" in older, false);
  assert.equal("question" in older, false);
  // Malformed context is dropped, never stored: version must be a positive integer, ids non-empty.
  const messy = sanitizeDrillRecord({ ...record("m", "2026-11-20T10:00:00Z"), playbook_id: "  ", playbook_version: 0, rule_id: 7, question: "   " });
  assert.ok(messy);
  assert.equal("playbook_id" in messy, false);
  assert.equal("playbook_version" in messy, false);
  assert.equal("rule_id" in messy, false);
  assert.equal("question" in messy, false);
  // A trade with no playbook records that plainly as null instead of omitting it.
  const noPlaybook = addDrillAnswer({ trade_id: "t2", kind: "take_it", answer: "pass", hidden: [], playbook_id: null, playbook_version: null, rule_id: null, question: "Take it?" });
  assert.ok(noPlaybook);
  assert.equal(noPlaybook.playbook_id, null);
  assert.equal(noPlaybook.rule_id, null);
  resetDrillsForTests();
});
