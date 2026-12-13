import test from "node:test";
import assert from "node:assert/strict";
import { getSkill, listSkills, SKILLS } from "../strategy-lab/registry.ts";
import { SERVER_SKILLS } from "../strategy-lab/registry-server.ts";
import { premarketContextSkill, eodReviewSkill } from "../strategy-lab/skills/daily-flow.ts";
import { buildBarSeries } from "../strategy-lab/series.ts";
import { executeSkills } from "../strategy-lab/execute.ts";
import type { SkillContext } from "../strategy-lab/types.ts";

function makeCtx(at = "2026-11-24T15:00:00Z", symbol = "MES"): SkillContext {
  const series = buildBarSeries(symbol, [{ time: Date.parse(at) - 60_000,
    open: 100, high: 101, low: 99, close: 100, volume: 10 }]);
  return { series, i: 0, params: { findingsStatus: "all", findingsLimit: 3 },
    spec: { symbol, tickSize: .25, pointValueUsd: 5 }, rSizeUsd: 0,
    levels: { asOf: Date.parse(at), levels: [], byKey: new Map() } };
}

test("daily-flow skills retain discovery ids and disclose review gate", () => {
  assert.equal(getSkill("premarketContext@1", SERVER_SKILLS), premarketContextSkill);
  assert.equal(getSkill("eodReview@1", SERVER_SKILLS), eodReviewSkill);
  assert.ok(SKILLS["premarketContext@1"] && SKILLS["eodReview@1"]);
  assert.ok(listSkills().some(m => m.id === "premarketContext"));
  assert.equal(eodReviewSkill.meta.status, "active");
});

test("premarket returns only the matching visible session's bundle", () => {
  const ctx = makeCtx();
  assert.deepEqual(premarketContextSkill.preflight(ctx), { ok: true });
  const res = premarketContextSkill.compute(ctx);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.values.sessionDate, "2026-11-24");
  const bundle = JSON.parse(String(res.values.bundleJson));
  assert.equal(bundle.sessionDate, "2026-11-24");
  assert.ok(Date.parse(bundle.cutoffAsOf) <= ctx.series.time[ctx.i] + 60_000);
  assert.ok(Number(res.values.canonicalLevelsCount) > 0);
  // Recovered knowledge was not demonstrably known at this historical anchor.
  assert.equal(bundle.findings.returned, 0);
});

test("wrong session, instrument and pre-cutoff requests cannot use the specimen", () => {
  for (const ctx of [makeCtx("2026-11-25T15:00:00Z"), makeCtx("2026-11-24T15:00:00Z", "MNQ"), makeCtx("2026-11-24T14:24:00Z")]) {
    const result = premarketContextSkill.compute(ctx);
    assert.equal(result.ok, false);
    if (!result.ok) assert.match(result.detail, /Requested Bridge context/);
  }
});

test("missing or inconsistent visible clock fails closed", () => {
  assert.equal(premarketContextSkill.compute({ params: {} } as SkillContext).ok, false);
  const ctx = makeCtx(); ctx.series.sessionDate[0] = "2026-11-25";
  assert.equal(premarketContextSkill.preflight(ctx).ok, false);
});

test("later bars cannot change requested decision-time context", () => {
  const bar = { time: Date.parse("2026-11-24T14:59:00Z"), open: 100, high: 101, low: 99, close: 100, volume: 10 };
  const input = { skillRefs: ["premarketContext@1"], bars: [bar], at: "2026-11-24T15:00:00Z" };
  const before = executeSkills(input);
  assert.deepEqual(executeSkills({ ...input, bars: [bar, { ...bar, time: bar.time + 60_000, high: 999 }] }), before);
});

test("EOD without authorized records is unavailable, never an empty-session success", () => {
  const result = eodReviewSkill.compute(makeCtx());
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.detail, /absent trade list is not a verified empty session/);
});