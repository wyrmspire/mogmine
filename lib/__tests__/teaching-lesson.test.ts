import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_DIALS,
  evaluateLesson,
  lessonCandles,
  lessonPrice,
} from "../teaching-lesson.ts";

test("default short specimen is Chris's average scale: 15 stop, 20 target", () => {
  const r = evaluateLesson("short", "A", DEFAULT_DIALS, false);
  assert.equal(r.levelLabel, "PDH");
  assert.equal(r.stop, 6002.5);
  assert.equal(r.risk, 15);
  assert.equal(r.target, 5967.5);
  assert.equal(r.obstacle, 5976);
  assert.equal(r.obstacleR.toFixed(2), "0.77");
  assert.equal(r.pass, true);
  assert.match(r.dialLine, /PASS/);
  assert.match(r.diffLine, /Same decision/);
});

test("long lesson is the exact mirror, same risk and R", () => {
  const r = evaluateLesson("long", "A", DEFAULT_DIALS, false);
  assert.equal(r.levelLabel, "PDL");
  assert.equal(r.ref, 5996.5);
  assert.equal(r.stop, 5981.5);
  assert.equal(r.risk, 15);
  assert.equal(r.target, 6016.5);
  assert.equal(r.obstacleR.toFixed(2), "0.77");
  assert.equal(lessonPrice("long", 5992), 5992);
  const [o, h, l, c] = lessonCandles("long")[18];
  assert.deepEqual([o, h, l, c], [5996, 5998, 5982.5, 5996.5]);
});

test("anchor and buffer move the stop; wider anchor, wider risk", () => {
  assert.equal(evaluateLesson("short", "B", DEFAULT_DIALS, false).risk, 20.5);
  assert.equal(evaluateLesson("short", "C", DEFAULT_DIALS, false).risk, 28.5);
  const tight = evaluateLesson("short", "A", { ...DEFAULT_DIALS, bufferTicks: 0 }, false);
  assert.equal(tight.stop, 6001.5);
  assert.equal(tight.risk, 14);
  assert.match(tight.diffLine, /vs\. default A/);
});

test("filter is honest both ways: under min and past cap both stop it", () => {
  const under = evaluateLesson("short", "A", { ...DEFAULT_DIALS, reclaimMin: 6 }, false);
  assert.equal(under.pass, false);
  assert.match(under.reasons[0], /under min/);
  const chase = evaluateLesson("short", "A", { ...DEFAULT_DIALS, distanceCap: 3 }, false);
  assert.equal(chase.pass, false);
  assert.match(chase.reasons[0], /chasing/);
  assert.match(chase.dialLine, /FILTER/);
});

test("skill chain is the six steps, replay honest about hidden vs revealed", () => {
  const hidden = evaluateLesson("short", "A", DEFAULT_DIALS, false);
  assert.deepEqual(hidden.chain.map((s) => s.step), ["Find", "Measure", "Place", "Filter", "Replay", "Explain"]);
  assert.equal(hidden.chain[4].value, "Hidden");
  const shown = evaluateLesson("short", "A", DEFAULT_DIALS, true);
  assert.equal(shown.chain[4].value, "Revealed");
});
