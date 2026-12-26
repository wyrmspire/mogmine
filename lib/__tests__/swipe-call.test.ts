import assert from "node:assert/strict";
import { test } from "node:test";
import { callProblem, callReason, isCallDeck, isPriceTap, lineAt, parseCallReason, priceAt, readCallCaption, shareOf } from "../swipe-call.ts";

const caption = "MES 5-minute candles up to 09:40 Central. [scale 0.05 0.65 7600.00 7540.00 7570.25]";

test("the scale is read off the caption and stripped from the words", () => {
  const { words, scale } = readCallCaption(caption);
  assert.equal(words, "MES 5-minute candles up to 09:40 Central.");
  assert.deepEqual(scale, { top: 0.05, bottom: 0.65, high: 7600, low: 7540, last: 7570.25 });
  assert.equal(readCallCaption("no scale here").scale, null);
  assert.equal(readCallCaption("bad [scale 0.9 0.1 7600.00 7540.00 7570.00]").scale, null);
});

test("a tap becomes a price on the tick, and back", () => {
  const scale = readCallCaption(caption).scale!;
  assert.equal(priceAt(scale, 0.05), 7600);
  assert.equal(priceAt(scale, 0.65), 7540);
  assert.equal(priceAt(scale, 0.3501), 7570);
  assert.ok(Math.abs(shareOf(scale, 7570) - 0.35) < 1e-9);
  assert.equal(isPriceTap(scale, 0.7), false, "the volume panel is not a price");
});

test("a take needs a stop and target on opposite sides, and reads back", () => {
  assert.match(callProblem({ entry: 100, stop: null, target: null })!, /stop/);
  assert.match(callProblem({ entry: 100, stop: 98, target: null })!, /target/);
  assert.match(callProblem({ entry: 100, stop: 98, target: 99 })!, /opposite/);
  assert.equal(callReason({ entry: 100, stop: 98, target: 99 }, "no"), "");
  const long = callReason({ entry: 100, stop: 98.25, target: 104 }, "  swept the low ");
  assert.deepEqual(parseCallReason(long), { side: "long", entry: 100, stop: 98.25, target: 104, words: "swept the low" });
  assert.equal(parseCallReason(callReason({ entry: 100, stop: 102, target: 95 }, ""))!.side, "short");
  assert.equal(parseCallReason("I like it"), null);
  assert.equal(isCallDeck({ deck_id: "calls-v1" }), true);
  assert.equal(isCallDeck({ deck_id: "failed-breakouts-v1" }), false);
});

test("a card with a zoomed-out picture carries both scales, and neither shows in the words", () => {
  const read = readCallCaption("Up to 09:40. [wide 0.05 0.65 7700.00 7500.00] [scale 0.05 0.65 7600.00 7540.00 7570.25]");
  assert.equal(read.words, "Up to 09:40.");
  assert.deepEqual(read.wide, { top: 0.05, bottom: 0.65, high: 7700, low: 7500, last: 7570.25 });
  assert.equal(read.scale!.high, 7600);
  assert.equal(readCallCaption(caption).wide, null);
  assert.equal(readCallCaption("x [wide 0.9 0.1 7700.00 7500.00] [scale 0.05 0.65 7600.00 7540.00 7570.25]").wide, null);
  // The same price sits in a different place on each picture, and reads back the same from either.
  for (const scale of [read.wide!, read.scale!]) assert.equal(priceAt(scale, shareOf(scale, 7585.5)), 7585.5);
});

test("a price off the picture waits at its edge with an arrow", () => {
  const scale = readCallCaption(caption).scale!;
  assert.deepEqual(lineAt(scale, 7650), { share: 0.05, off: " ↑" });
  assert.deepEqual(lineAt(scale, 7500), { share: 0.65, off: " ↓" });
  assert.equal(lineAt(scale, 7570).off, "");
});
