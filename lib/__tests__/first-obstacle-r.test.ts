import assert from "node:assert/strict";
import test from "node:test";
import { FIRST_OBSTACLE_LESSON } from "../lessons/first-obstacle-r.ts";

test("lesson specimens keep obstacle R below destination R", () => {
  for (const s of FIRST_OBSTACLE_LESSON.specimens) {
    assert.ok(s.firstObstacleR < s.destinationR, s.id);
    assert.ok(s.stopPoints > 0, s.id);
    assert.match(s.image, /^\/lessons\/.+\.svg$/);
  }
});

test("the bad-shape specimen risks more than the obstacle pays", () => {
  const bad = FIRST_OBSTACLE_LESSON.specimens[0];
  assert.ok(bad.firstObstacleR < 1);
  const fair = FIRST_OBSTACLE_LESSON.specimens[1];
  assert.ok(fair.firstObstacleR >= 1);
});
