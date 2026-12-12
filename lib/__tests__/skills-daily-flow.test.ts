import test from "node:test";
import assert from "node:assert/strict";
import { getSkill, listSkills, SKILLS } from "../strategy-lab/registry.ts";
import { premarketContextSkill, eodReviewSkill } from "../strategy-lab/skills/daily-flow.ts";
import type { SkillContext, Value } from "../strategy-lab/types.ts";

function makeCtx(params: Record<string, Value> = {}): SkillContext {
  return { params } as unknown as SkillContext;
}

test("daily-flow skills are registered in SKILLS", () => {
  assert.equal(getSkill("premarketContext@1"), premarketContextSkill);
  assert.equal(getSkill("eodReview@1"), eodReviewSkill);
  assert.ok(SKILLS["premarketContext@1"]);
  assert.ok(SKILLS["eodReview@1"]);
  const ids = listSkills().map((m) => m.id);
  assert.ok(ids.includes("premarketContext"));
  assert.ok(ids.includes("eodReview"));
});

test("premarketContext@1 returns simulated premarket bundle", () => {
  const ctx = makeCtx({ findingsStatus: "all", findingsLimit: 3 });
  assert.deepEqual(premarketContextSkill.preflight(ctx), { ok: true });
  const res = premarketContextSkill.compute(ctx);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.values.mode, "simulated");
  assert.equal(typeof res.values.sessionDate, "string");
  assert.equal(typeof res.values.adrValue, "number");
  assert.ok(Number(res.values.canonicalLevelsCount) > 0);
  assert.ok(Number(res.values.findingsReturned) <= 3);
  assert.equal(typeof res.values.summaryText, "string");
  assert.equal(typeof res.values.bundleJson, "string");
});

test("eodReview@1 returns simulated EOD review summary", () => {
  const ctx = makeCtx({ findingsStatus: "all", findingsLimit: 2 });
  assert.deepEqual(eodReviewSkill.preflight(ctx), { ok: true });
  const res = eodReviewSkill.compute(ctx);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.values.mode, "simulated");
  assert.equal(typeof res.values.sessionDate, "string");
  assert.equal(res.values.tradesCount, 0);
  assert.equal(res.values.totalNetR, 0);
  assert.ok(String(res.values.summaryMarkdown).includes("Mode: simulated"));
  assert.equal(typeof res.values.summaryJson, "string");
});
