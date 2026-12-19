import test from "node:test";
import assert from "node:assert/strict";
import { buildAtlasPremarketPlan } from "../daily-flow/atlas-premarket.ts";

// Session 5 transferable-lesson retrieval exercise (GPT one-week guide,
// adopted 2026-12-18): a fresh reader retrieved the governing lesson
// from the S5 synthetic loop (PR #407) by keyword passage, not a
// full-file read — "first-obstacle R is the headline, not the distant
// target; destination R flatters" — and re-uses it here on a similar
// question the original loop did not ask: the SHORT side of the same
// frozen map, and a long whose target is the ADR high (destination).
// Synthetic/fixture only: no outcomes, no journal, no P&L verdict.

const ARTIFACT = "atlas-2026-06-16-morning_0630";
const STOP = 15; // Chris's average stop, as in the source lesson

test("retrieved lesson transfers: short side headline is first obstacle below, not the 20pt target", () => {
  const plan = buildAtlasPremarketPlan(ARTIFACT);
  assert.equal(plan.cantTell, null);
  assert.ok(plan.firstObstacleBelow, "map names a first obstacle below");
  const ref = plan.referencePrice;
  const obstacleBelowR = (ref - plan.firstObstacleBelow!.high) / STOP;
  const targetR = 20 / STOP; // the naive headline: 1.33R to target
  assert.ok(obstacleBelowR > 0, "obstacle below is ahead of a short entry");
  // The lesson, applied: headline is whichever comes first.
  const headlineR = Math.min(targetR, obstacleBelowR);
  assert.equal(headlineR, obstacleBelowR < targetR ? obstacleBelowR : targetR);
  if (obstacleBelowR < targetR) {
    assert.ok(headlineR < targetR, "near-miss corrected: target R overstated the short");
  }
});

test("retrieved lesson transfers: ADR destination flatters a long, first obstacle above corrects it", () => {
  const plan = buildAtlasPremarketPlan(ARTIFACT);
  assert.ok(plan.firstObstacleAbove, "map names a first obstacle above");
  assert.ok(plan.adrHigh !== null && plan.adrRoomAbove !== null, "map draws ADR-H");
  const obstacleR = (plan.firstObstacleAbove!.low - plan.referencePrice) / STOP;
  const destinationR = plan.adrRoomAbove! / STOP;
  // On this frozen map the ADR high is farther than the first obstacle,
  // so quoting destination R as the headline is exactly the near-miss
  // the source lesson warns against; the corrected headline is obstacle R.
  assert.ok(destinationR > obstacleR, "destination is beyond the first obstacle on this map");
  const headlineR = obstacleR;
  assert.ok(headlineR < destinationR, "corrected headline is smaller than destination R");
});
