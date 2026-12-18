import test from "node:test";
import assert from "node:assert/strict";
import { createExtremeAccumulator, windowExtremes } from "../window-extremes.ts";

test("windowExtremes returns undefined for an empty window", () => {
  assert.equal(windowExtremes([]), undefined);
});

test("windowExtremes reduces a window to high/low with their bar times", () => {
  const r = windowExtremes([
    { high: 10, low: 8, time: 1000 },
    { high: 12, low: 9, time: 2000 },
    { high: 11, low: 7, time: 3000 },
  ]);
  assert.deepEqual(r, { high: 12, highTime: 2000, low: 7, lowTime: 3000 });
});

test("windowExtremes: first bar wins a tied extreme", () => {
  const r = windowExtremes([
    { high: 12, low: 7, time: 1000 },
    { high: 12, low: 7, time: 2000 },
  ]);
  assert.equal(r?.highTime, 1000);
  assert.equal(r?.lowTime, 1000);
});

test("accumulator starts at -Infinity/+Infinity with count 0 (Lab empty-scan contract)", () => {
  const acc = createExtremeAccumulator();
  assert.equal(acc.high, -Infinity);
  assert.equal(acc.low, Infinity);
  assert.equal(acc.count, 0);
});

test("accumulator accumulates the same extremes as windowExtremes", () => {
  const acc = createExtremeAccumulator();
  acc.add(10, 8, 1000); acc.add(12, 9, 2000); acc.add(11, 7, 3000);
  assert.deepEqual([acc.high, acc.highTime, acc.low, acc.lowTime, acc.count], [12, 2000, 7, 3000, 3]);
});
