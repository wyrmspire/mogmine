import assert from "node:assert/strict";
import { test } from "node:test";
import { groupInbox, revisionLabel, rowsToInboxItems } from "../scenario/inbox-view.ts";

const row = (id: string, rev: number) => ({
  id, decision_id: `dec-${id}`, policy_version: "mech-replay-v2",
  blind_sha256: "a".repeat(64), current_revision: rev, created_at: "2026-12-13T00:00:00Z",
});

test("rows map to identity + revision only, awaiting at revision 0", () => {
  const items = rowsToInboxItems([row("1", 0), row("2", 3)]);
  assert.ok(items);
  assert.equal(items[0].awaitingJudgment, true);
  assert.equal(items[1].awaitingJudgment, false);
  assert.deepEqual(Object.keys(items[0]).sort(),
    ["awaitingJudgment", "blindSha256", "createdAt", "currentRevision", "decisionId", "id", "policyVersion"]);
});

test("a malformed row hides the whole list (fail closed)", () => {
  assert.equal(rowsToInboxItems([{ id: 7 }]), null);
  assert.equal(rowsToInboxItems(null), null);
  assert.deepEqual(rowsToInboxItems([]), []);
});

test("grouping puts needs-your-call first; corrections named in the label", () => {
  const items = rowsToInboxItems([row("1", 1), row("2", 0), row("3", 3)])!;
  const groups = groupInbox(items);
  assert.deepEqual(groups.map((g) => [g.label, g.items.map((i) => i.id)]),
    [["Needs your call", ["2"]], ["Answered", ["1", "3"]]]);
  assert.equal(revisionLabel(items[1]), "awaiting judgment");
  assert.equal(revisionLabel(items[0]), "answered");
  assert.equal(revisionLabel(items[2]), "answered · 2 corrections");
});
