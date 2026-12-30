// The yes/no swiper (Chris, 2026-12-26: "like tinder").
import assert from "node:assert/strict";
import test from "node:test";
import { swipeReasonAllowed } from "../swipe-reason.ts";
import { dragVerdict, parseYesNoReason, yesNoReason } from "../swipe-yesno.ts";
import { parseSwipeJudgmentInput } from "../swipe/server.ts";

const deck = { deck_id: "yesno-v1" };

test("an answer keeps how long he looked, and reads back", () => {
  assert.equal(yesNoReason("something_here", 2340), "yes 2.3s");
  assert.equal(yesNoReason("nothing_here", 800), "no 0.8s");
  assert.equal(yesNoReason("nothing_here", 9e9), "no 600.0s");
  assert.equal(parseYesNoReason("something_here", "yes 2.3s"), 2.3);
  assert.equal(parseYesNoReason("nothing_here", "no 600.0s"), 600);
  assert.equal(parseYesNoReason("nothing_here", "yes 2.3s"), null, "the words must match the answer");
});

test("a yes/no deck takes only its own answers, and other decks do not take them for a no", () => {
  assert.ok(swipeReasonAllowed(deck, "something_here", "yes 1.0s"));
  assert.ok(swipeReasonAllowed(deck, "nothing_here", "no 1.0s"));
  assert.ok(swipeReasonAllowed(deck, "cant_tell", ""));
  for (const [verdict, reason] of [["something_here", "typed"], ["nothing_here", ""], ["nothing_here", "not yet"], ["cant_tell", "no 1.0s"]] as const) {
    assert.ok(!swipeReasonAllowed(deck, verdict, reason), `${verdict} ${reason}`);
  }
  assert.ok(!swipeReasonAllowed({ deck_id: "calls-v2" }, "nothing_here", "no 1.0s"));
  const sent = { deck_id: "yesno-v1", deck_version: "a".repeat(64), card_id: "call-001", verdict: "nothing_here", reason: "no 1.2s" };
  assert.ok(parseSwipeJudgmentInput(sent).ok);
});

test("a long drag or a quick flick answers; a small, slow or up-and-down one falls back", () => {
  for (const side of [1, -1]) {
    const verdict = side > 0 ? "something_here" : "nothing_here";
    assert.equal(dragVerdict(side * 120, 20, 900), verdict);
    assert.equal(dragVerdict(side * 45, 5, 60), verdict, "flick");
    assert.equal(dragVerdict(side * 45, 5, 600), null);
    assert.equal(dragVerdict(side * 20, 0, 10), null);
    assert.equal(dragVerdict(side * 120, 200, 200), null);
  }
});
