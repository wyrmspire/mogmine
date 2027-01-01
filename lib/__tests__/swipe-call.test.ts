import assert from "node:assert/strict";
import { test } from "node:test";
import { CALL_EXTRA_MAX, callProblem, callReason, callSummary, isCallDeck, isPriceTap, lineAt, movePart, parseCallReason, priceAt, readCallCaption, shareOf, startCall } from "../swipe-call.ts";
import { SWIPE_REASON_MAX } from "../swipe-trainer.ts";

const caption = "MES 5-minute candles up to 09:40 Central. [scale 0.05 0.65 7600.00 7540.00 7570.25]";

const UNKNOWN = { stop: "unknown", target: "unknown", entry: "unknown", zoomed: null, seconds: null };
const how = (own: { stop: boolean; target: boolean }, more = {}) => ({ own, entryPlaced: false, zoomed: false, seconds: 12.4, ...more });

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
  assert.deepEqual(parseCallReason(long), { side: "long", entry: 100, stop: 98.25, target: 104, words: "swept the low", origin: UNKNOWN });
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

test("Long and Short start at a 10 point stop and 1.5R", () => {
  assert.deepEqual(startCall(7517.25, "long").call, { entry: 7517.25, stop: 7507.25, target: 7532.25 });
  assert.deepEqual(startCall(7517.25, "short").call, { entry: 7517.25, stop: 7527.25, target: 7502.25 });
  assert.equal(callSummary(startCall(7500, "short").call), "Short, 10.00 point stop, 1.5R.");
  assert.equal(callReason(startCall(7500, "long").call, ""), "take long entry 7500.00 stop 7490.00 target 7515.00");
});

test("a price he has not set follows, and one he set stays", () => {
  let draft = startCall(7500, "long");
  draft = movePart(draft, "entry", 7498);
  assert.deepEqual(draft.call, { entry: 7498, stop: 7488, target: 7513 });
  draft = movePart(draft, "stop", 7494);
  assert.deepEqual(draft.call, { entry: 7498, stop: 7494, target: 7504 });
  draft = movePart(draft, "target", 7510);
  draft = movePart(draft, "stop", 7490);
  draft = movePart(draft, "entry", 7499);
  assert.deepEqual(draft.call, { entry: 7499, stop: 7490, target: 7510 });
});

test("a stop tapped first fills in the target, on either side, and a stop on the entry fills in nothing", () => {
  const empty = { call: { entry: 7500, stop: null, target: null }, own: { stop: false, target: false } };
  assert.equal(movePart(empty, "stop", 7492).call.target, 7512);
  assert.equal(movePart(empty, "stop", 7508).call.target, 7488);
  assert.equal(movePart(empty, "stop", 7500).call.target, null);
  assert.equal(movePart(empty, "entry", 7501).call.stop, null);
});

test("a saved take says which prices he set himself", () => {
  // Long, saved as it came.
  const start = startCall(7500, "long");
  const untouched = callReason(start.call, "", how(start.own));
  assert.equal(untouched, "take long entry 7500.00 stop 7490.00 target 7515.00 | placement-v2 stop=default target=default entry=last zoom=no secs=12");
  assert.deepEqual(parseCallReason(untouched)!.origin, { stop: "default", target: "default", entry: "last", zoomed: false, seconds: 12 });
  // His stop, our 1.5R.
  const stop = movePart(start, "stop", 7494);
  const own = parseCallReason(callReason(stop.call, "under the low | second test", how(stop.own, { zoomed: true })))!;
  assert.deepEqual([own.stop, own.target, own.words, own.origin.stop, own.origin.target, own.origin.zoomed], [7494, 7509, "under the low | second test", "placed", "derived", true]);
  // Words that end in a bar do not hide the marker.
  const bar = parseCallReason(callReason(stop.call, "saw a sweep |", how(stop.own)))!;
  assert.deepEqual([bar.words, bar.origin.stop], ["saw a sweep |", "placed"]);
  // Put exactly where the default was: still his.
  const same = movePart(movePart(start, "stop", 7489), "stop", 7490);
  assert.deepEqual(same.call, start.call);
  assert.equal(parseCallReason(callReason(same.call, "", how(same.own)))!.origin.stop, "placed");
  // Moving the entry keeps both as they were, and says the entry moved.
  const entry = movePart(start, "entry", 7498);
  const moved = parseCallReason(callReason(entry.call, "", how(entry.own, { entryPlaced: true })))!.origin;
  assert.deepEqual([moved.stop, moved.target, moved.entry], ["default", "default", "placed"]);
  // Long pressed again puts the defaults back.
  assert.deepEqual(startCall(stop.call.entry, "long").own, { stop: false, target: false });
});

test("old takes stay unknown and a broken marker is refused", () => {
  const old = "take short entry 7500.00 stop 7510.00 target 7485.00";
  assert.deepEqual(parseCallReason(old)!.origin, UNKNOWN);
  assert.equal(parseCallReason(`${old} | faded it`)!.words, "faded it");
  assert.equal(parseCallReason(`${old} | placement-v2 stop=placed target=derived`)!.origin.stop, "placed");
  for (const bad of ["placement-v2", "placement-v2 stop=mine target=default", "placement-v2 stop=default", "placement-v2 stop=default target=derived", "placement-v2 stop=placed target=default",
    "placement-v2 stop=default target=default entry=last", "placement-v2 stop=default target=default extra", "placement-v20 stop=default target=default"])
    assert.equal(parseCallReason(`${old} | words | ${bad}`), null, bad);
});

test("his longest words still fit with the prices and the marker", () => {
  const call = { entry: 12345.75, stop: 12355.75, target: 12325.75 };
  const saved = callReason(call, "x".repeat((SWIPE_REASON_MAX - CALL_EXTRA_MAX)), how({ stop: true, target: true }, { entryPlaced: true, zoomed: true, seconds: 1e9 }));
  assert.ok(saved.length <= SWIPE_REASON_MAX);
  assert.equal(parseCallReason(saved)!.words.length, (SWIPE_REASON_MAX - CALL_EXTRA_MAX));
});
