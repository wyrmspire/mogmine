import test from "node:test";
import assert from "node:assert/strict";
import {
  applyChronologicalCut,
  buildResearchRunPlan,
  computeDefaultHoldoutSplit,
  freezeRecipeForValidation,
  reconcileRecipeChange,
  recordInspectedDiscovery,
  setHoldoutMode,
  unfreezeRecipe,
  validateHoldoutRun,
} from "../strategy-lab/holdout.ts";

const TEN_SESSIONS = [
  "2026-11-10",
  "2026-11-01",
  "2026-11-05",
  "2026-11-03",
  "2026-11-08",
  "2026-11-02",
  "2026-11-07",
  "2026-11-04",
  "2026-11-09",
  "2026-11-06",
];

test("computeDefaultHoldoutSplit chronologically splits ~70% earliest discovery and ~30% latest validation", () => {
  const split = computeDefaultHoldoutSplit([...TEN_SESSIONS, "2026-11-05", "  "]);
  assert.equal(split.mode, "discovery");
  assert.equal(split.frozenRecipeHash, null);
  assert.deepEqual(split.inspectedDiscoverySessions, []);
  assert.deepEqual(split.discoverySessions, [
    "2026-11-01",
    "2026-11-02",
    "2026-11-03",
    "2026-11-04",
    "2026-11-05",
    "2026-11-06",
    "2026-11-07",
  ]);
  assert.deepEqual(split.validationSessions, [
    "2026-11-08",
    "2026-11-09",
    "2026-11-10",
  ]);
});

test("computeDefaultHoldoutSplit handles < 2 sessions and custom ratios cleanly", () => {
  const empty = computeDefaultHoldoutSplit([]);
  assert.deepEqual(empty.discoverySessions, []);
  assert.deepEqual(empty.validationSessions, []);
  assert.equal(empty.mode, "discovery");

  const single = computeDefaultHoldoutSplit(["2026-11-14"]);
  assert.deepEqual(single.discoverySessions, ["2026-11-14"]);
  assert.deepEqual(single.validationSessions, []);
  assert.equal(single.mode, "discovery");

  const two = computeDefaultHoldoutSplit(["2026-11-15", "2026-11-14"]);
  assert.deepEqual(two.discoverySessions, ["2026-11-14"]);
  assert.deepEqual(two.validationSessions, ["2026-11-15"]);

  const custom = computeDefaultHoldoutSplit(TEN_SESSIONS, 0.2);
  assert.equal(custom.discoverySessions.length, 8);
  assert.equal(custom.validationSessions.length, 2);
});

test("editing a frozen recipe resets mode to discovery and clears frozenRecipeHash", () => {
  const base = computeDefaultHoldoutSplit(TEN_SESSIONS);
  const frozen = setHoldoutMode(freezeRecipeForValidation(base, "abcd1234"), "validation");
  assert.equal(frozen.mode, "validation");
  assert.equal(frozen.frozenRecipeHash, "abcd1234");

  const sameRecipe = reconcileRecipeChange(frozen, "abcd1234");
  assert.equal(sameRecipe.mode, "validation");
  assert.equal(sameRecipe.frozenRecipeHash, "abcd1234");

  const edited = reconcileRecipeChange(frozen, "ef998877");
  assert.equal(edited.mode, "discovery");
  assert.equal(edited.frozenRecipeHash, null);

  const staleAttempt = validateHoldoutRun({
    mode: "validation",
    recipeHash: "ef998877",
    frozenRecipeHash: "abcd1234",
    discoverySessions: base.discoverySessions,
    validationSessions: base.validationSessions,
    inspectedDiscoverySessions: [],
  });
  assert.equal(staleAttempt.allowed, false);
  assert.equal(staleAttempt.stage, "discovery");
  assert.match(staleAttempt.reason, /edited after freezing/i);

  const unlockedAttempt = validateHoldoutRun({
    mode: "validation",
    recipeHash: "ef998877",
    frozenRecipeHash: null,
    discoverySessions: base.discoverySessions,
    validationSessions: base.validationSessions,
    inspectedDiscoverySessions: [],
  });
  assert.equal(unlockedAttempt.allowed, false);
  assert.equal(unlockedAttempt.stage, "discovery");
  assert.match(unlockedAttempt.reason, /not frozen/i);
});

test("validateHoldoutRun blocks overlap with discovery or previously inspected discovery sessions", () => {
  const base = computeDefaultHoldoutSplit(TEN_SESSIONS);
  const frozen = freezeRecipeForValidation(base, "a1b2c3d4");

  const overlapDiscovery = validateHoldoutRun({
    mode: "validation",
    recipeHash: "a1b2c3d4",
    frozenRecipeHash: frozen.frozenRecipeHash,
    discoverySessions: frozen.discoverySessions,
    validationSessions: ["2026-11-07", "2026-11-08"],
    inspectedDiscoverySessions: [],
  });
  assert.equal(overlapDiscovery.allowed, false);
  assert.equal(overlapDiscovery.stage, "discovery");
  assert.match(overlapDiscovery.reason, /overlaps discovery/i);
  assert.match(overlapDiscovery.reason, /2026-11-07/);

  const afterDiscovery = recordInspectedDiscovery(frozen, ["2026-11-08", "2026-11-09"]);
  const shrunk = applyChronologicalCut(afterDiscovery, TEN_SESSIONS, 7);
  const overlapInspected = validateHoldoutRun({
    mode: "validation",
    recipeHash: "a1b2c3d4",
    frozenRecipeHash: shrunk.frozenRecipeHash,
    discoverySessions: shrunk.discoverySessions,
    validationSessions: shrunk.validationSessions,
    inspectedDiscoverySessions: shrunk.inspectedDiscoverySessions,
  });
  assert.equal(overlapInspected.allowed, false);
  assert.equal(overlapInspected.stage, "discovery");
  assert.match(overlapInspected.reason, /previously inspected discovery/i);
  assert.match(overlapInspected.reason, /2026-11-08/);

  const emptyValidation = validateHoldoutRun({
    mode: "validation",
    recipeHash: "a1b2c3d4",
    frozenRecipeHash: frozen.frozenRecipeHash,
    discoverySessions: frozen.discoverySessions,
    validationSessions: [],
    inspectedDiscoverySessions: [],
  });
  assert.equal(emptyValidation.allowed, false);
  assert.equal(emptyValidation.stage, "discovery");
  assert.match(emptyValidation.reason, /empty/i);
});

test("valid frozen held-out validation passes and builds a validation ResearchRunPlan", () => {
  const base = computeDefaultHoldoutSplit(TEN_SESSIONS);
  const inspected = recordInspectedDiscovery(base, base.discoverySessions);
  const frozen = setHoldoutMode(freezeRecipeForValidation(inspected, "cafe1234"), "validation");

  const verdict = validateHoldoutRun({
    mode: frozen.mode,
    recipeHash: "cafe1234",
    frozenRecipeHash: frozen.frozenRecipeHash,
    discoverySessions: frozen.discoverySessions,
    validationSessions: frozen.validationSessions,
    inspectedDiscoverySessions: frozen.inspectedDiscoverySessions,
  });
  assert.deepEqual(verdict, { allowed: true, stage: "validation", reason: null });

  const plan = buildResearchRunPlan(frozen, "cafe1234", 3);
  assert.deepEqual(plan, {
    mode: "validation",
    frozenRecipeHash: "cafe1234",
    discoverySessions: frozen.discoverySessions,
    validationSessions: frozen.validationSessions,
    priorTrialCount: 3,
  });

  const unfrozen = unfreezeRecipe(frozen);
  const fallbackPlan = buildResearchRunPlan(unfrozen, "cafe1234", 4);
  assert.equal(fallbackPlan.mode, "discovery");
  assert.equal(fallbackPlan.frozenRecipeHash, undefined);
  assert.equal(fallbackPlan.priorTrialCount, 4);
});
