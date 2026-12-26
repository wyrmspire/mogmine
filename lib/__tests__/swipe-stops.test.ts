import assert from "node:assert/strict";
import { test } from "node:test";
import { isStopsDeck, parseStopsReason, stopsReason } from "../swipe-stops.ts";
import { SWIPE_REASON_MAX, sanitizeSwipeJudgment } from "../swipe-trainer.ts";

test("only a stops deck asks leave or tighten", () => {
  assert.equal(isStopsDeck({ deck_id: "stops-v1" }), true);
  assert.equal(isStopsDeck({ deck_id: "calls-v1" }), false);
});

test("tighten needs no words, and reads back with or without them", () => {
  assert.equal(stopsReason(), "tighten");
  assert.deepEqual(parseStopsReason(stopsReason("  ")), { words: "" });
  assert.deepEqual(parseStopsReason(stopsReason(" lost the level ")), { words: "lost the level" });
  assert.equal(parseStopsReason("tightening"), null);
  assert.equal(parseStopsReason("I like it"), null);
});

test("a tighten without words is a valid saved answer", () => {
  const deck = { deck_id: "stops-v1", deck_version: "v", question: "q", cards: [{ card_id: "stop-001", caption: "c", session_date: null, story: null, picture: { src: "x" } }] };
  const saved = sanitizeSwipeJudgment({ user_id: "u", deck_id: "stops-v1", deck_version: "v", card_id: "stop-001", verdict: "something_here", reason: stopsReason(), judged_at: "2026-12-26T00:00:00Z" }, deck);
  assert.equal(saved?.reason, "tighten");
  assert.ok(stopsReason("x".repeat(SWIPE_REASON_MAX - stopsReason("x").length + 1)).length <= SWIPE_REASON_MAX);
});
