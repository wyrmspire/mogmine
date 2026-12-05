import assert from "node:assert/strict";
import { test } from "node:test";
import { GUIDES, validateGuideRegistry } from "../guides/registry.ts";
import { clampStepIndex, filterStepsByAnchors, shouldAutoShowGuide } from "../guides/logic.ts";
import { parseGuideProgress, withGuideRouteCompleted } from "../guides/progress.ts";

test("the guide registry is valid and uses route-leading keys and unique ids", () => {
  assert.deepEqual(validateGuideRegistry(GUIDES), []);
  for (const [route, steps] of Object.entries(GUIDES)) {
    assert.equal(route.startsWith("/"), true);
    assert.equal(new Set(steps.map((step) => step.id)).size, steps.length);
  }
});

test("registry validation reports malformed guides", () => {
  const problems = validateGuideRegistry({ bad: [{ id: "same", anchor: "", title: "Title", body: "Body" }, { id: "same", anchor: "ok", title: "", body: "" }], "/empty": [] });
  assert.equal(problems.some((problem) => problem.includes("must start")), true);
  assert.equal(problems.some((problem) => problem.includes("duplicate")), true);
  assert.equal(problems.some((problem) => problem.includes("empty anchor")), true);
  assert.equal(problems.some((problem) => problem.includes("at least one")), true);
});

test("auto-show gating requires enabled, steps, and incomplete progress", () => {
  const steps = GUIDES["/"];
  assert.equal(shouldAutoShowGuide({ enabled: false, steps, completed: false }), false);
  assert.equal(shouldAutoShowGuide({ enabled: true, steps, completed: true }), false);
  assert.equal(shouldAutoShowGuide({ enabled: true, steps: undefined, completed: false }), false);
  assert.equal(shouldAutoShowGuide({ enabled: true, steps: [], completed: false }), false);
  assert.equal(shouldAutoShowGuide({ enabled: true, steps, completed: false }), true);
});

test("guide progress sanitizes malformed values and pure completion does not mutate", () => {
  const marked = withGuideRouteCompleted({ completed: {} }, "/", "2026-12-05T00:00:00.000Z");
  assert.deepEqual(parseGuideProgress(marked), marked);
  for (const raw of [null, "text", [], { completed: [] }, { completed: { "/": 4 } }, { nope: true }]) assert.deepEqual(parseGuideProgress(raw), { completed: {} });
  const original = { completed: { "/state": "old" } };
  const next = withGuideRouteCompleted(original, "/", "now");
  assert.deepEqual(original, { completed: { "/state": "old" } });
  assert.deepEqual(next.completed, { "/state": "old", "/": "now" });
});

test("step filtering preserves order and index clamping stays in bounds", () => {
  const steps = GUIDES["/"].slice(0, 3);
  assert.deepEqual(filterStepsByAnchors(steps, new Set(["today-plan", "today-head"])).map((step) => step.anchor), ["today-head", "today-plan"]);
  assert.equal(clampStepIndex(-3, 2), 0);
  assert.equal(clampStepIndex(9, 2), 1);
  assert.equal(clampStepIndex(1.9, 2), 1);
  assert.equal(clampStepIndex(1, 0), 0);
});
