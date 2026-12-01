import test from "node:test";
import assert from "node:assert/strict";
import { sanitizeIntentions, sanitizePlanningSession } from "../plans-sanitize.ts";
import { getPlan, addPlan, updatePlan, resetPlansForTests } from "../plans-store.ts";
import { planStateAsOf } from "../plans.ts";

const base = { id: "p1", session_date: "2026-12-01", name: "Pre-market", created_at: "2026-11-01T10:00:00.000Z" };

test("sanitizeIntentions trims, caps at 2000, omits empty", () => {
  assert.deepEqual(sanitizeIntentions({ thesis: "  buy dip  ", risk: "", targets: 5, extra: "x" }), { thesis: "buy dip" });
  assert.equal(sanitizeIntentions({ thesis: "   " }), undefined);
  assert.equal(sanitizeIntentions("nope"), undefined);
  assert.equal(sanitizeIntentions({ thesis: "a".repeat(2500) })?.thesis?.length, 2000);
});

test("legacy plans without intentions stay valid and gain no field", () => {
  const plan = sanitizePlanningSession(base);
  assert.ok(plan);
  assert.equal("intentions" in plan, false);
  const withIt = sanitizePlanningSession({ ...base, intentions: { invalidation: "below 5000", management: " " } });
  assert.deepEqual(withIt?.intentions, { invalidation: "below 5000" });
});

test("revisions snapshot intentions and planStateAsOf returns them", () => {
  resetPlansForTests();
  const plan = sanitizePlanningSession({ ...base, intentions: { thesis: "first" } })!;
  addPlan(plan);
  updatePlan("p1", { intentions: { thesis: "second", risk: "1R" } });
  const updated = getPlan("p1")!;
  assert.deepEqual(updated.intentions, { thesis: "second", risk: "1R" });
  assert.deepEqual(updated.revisions[0].intentions, { thesis: "first" });
  const asOf = planStateAsOf(updated, Date.parse(updated.created_at));
  assert.deepEqual(asOf?.intentions, { thesis: "first" });
  updatePlan("p1", { intentions: {} });
  assert.equal(getPlan("p1")!.intentions, undefined);
  updatePlan("p1", { name: "Renamed" });
  assert.equal(getPlan("p1")!.intentions, undefined);
});
