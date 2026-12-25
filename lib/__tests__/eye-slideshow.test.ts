// Slideshow decks (MogSort ux/2026-12-22-slideshow-surface-define.md):
// items sharing the id prefix before the final -NN form one deck, ordered
// by that number. Pure view logic: no SDK, no I/O.
import test from "node:test";
import assert from "node:assert/strict";
import { eyeSwipeChoice, eyeSwipeDirection, foldEyeItems, groupEyeSlideshows, eyeSlideRef } from "../eye/view.ts";
import { eyeSwipeHold } from "../eye/swipe.ts";

const T = (day: number) => `2026-12-${String(day).padStart(2, "0")}T12:00:00.000Z`;

function itemRow(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "item-1", agent: "Tappy", category: "picture_verdict", priority: "normal",
    question: "Does this look right?", detail: null, options: null, artifact: null,
    status: "awaiting", seen_at: null, answered_at: null, created_at: T(10),
    ...over,
  };
}

function views(rows: Record<string, unknown>[]) {
  const items = foldEyeItems(rows, [], []);
  assert.ok(items);
  return items;
}

test("eyeSlideRef parses only a trailing -NN", () => {
  assert.deepEqual(eyeSlideRef("q7-pic150-07"), { setId: "q7-pic150", slide: 7 });
  assert.deepEqual(eyeSlideRef("roll-v3-20"), { setId: "roll-v3", slide: 20 });
  assert.equal(eyeSlideRef("w4-pick"), null);
  assert.equal(eyeSlideRef("plain"), null);
  assert.equal(eyeSlideRef("-07"), null);
});

test("a full set groups into one deck in numeric slide order", () => {
  const rows = [10, 2, 1, 12, 3].map((n) =>
    itemRow({ id: `q7-pic150-${String(n).padStart(2, "0")}` }));
  const decks = groupEyeSlideshows(views(rows));
  assert.equal(decks.length, 1);
  assert.equal(decks[0].setId, "q7-pic150");
  assert.deepEqual(decks[0].slides.map((s) => s.id),
    ["q7-pic150-01", "q7-pic150-02", "q7-pic150-03", "q7-pic150-10", "q7-pic150-12"]);
  assert.equal(decks[0].awaitingCount, 5);
  assert.equal(decks[0].title, "Does this look right?");
});

test("singletons and unnumbered items are not decks; sets stay separate", () => {
  const rows = [
    itemRow({ id: "solo-01" }),
    itemRow({ id: "w4-pick" }),
    itemRow({ id: "roll-v3-02" }),
    itemRow({ id: "roll-v3-01" }),
    itemRow({ id: "q7-pic-01" }),
    itemRow({ id: "q7-pic-02" }),
  ];
  const decks = groupEyeSlideshows(views(rows));
  assert.deepEqual(decks.map((d) => d.setId), ["roll-v3", "q7-pic"]);
});

test("awaitingCount counts only slides still waiting", () => {
  const rows = [
    itemRow({ id: "set-a-01", status: "answered", answered_at: T(11) }),
    itemRow({ id: "set-a-02" }),
    itemRow({ id: "set-a-03" }),
  ];
  const decks = groupEyeSlideshows(views(rows));
  assert.equal(decks.length, 1);
  assert.equal(decks[0].awaitingCount, 2);
  assert.equal(decks[0].slides.length, 3);
});

test("swipe answers yes on right and no on left for named options", () => {
  const [item] = views([itemRow({
    id: "set-b-01",
    options: [
      { id: "yes", label: "Yes — that is the turn" },
      { id: "no", label: "No — not the turn I mean" },
    ],
  })]);
  assert.equal(eyeSwipeChoice(item, "right"), "yes");
  assert.equal(eyeSwipeChoice(item, "left"), "no");
});

test("swipe falls back to position only for exactly two options", () => {
  const [pair] = views([itemRow({
    id: "set-c-01",
    options: [
      { id: "keep", label: "Keep it" },
      { id: "drop", label: "Drop it" },
    ],
  })]);
  assert.equal(eyeSwipeChoice(pair, "right"), "keep");
  assert.equal(eyeSwipeChoice(pair, "left"), "drop");
  const [trio] = views([itemRow({
    id: "set-d-01",
    options: [
      { id: "a", label: "A" },
      { id: "b", label: "B" },
      { id: "c", label: "C" },
    ],
  })]);
  assert.equal(eyeSwipeChoice(trio, "right"), null);
  assert.equal(eyeSwipeChoice(trio, "left"), null);
  const [none] = views([itemRow({ id: "set-e-01" })]);
  assert.equal(eyeSwipeChoice(none, "right"), null);
});

test("swipe direction needs a clear horizontal move", () => {
  assert.equal(eyeSwipeDirection(120, 10), "right");
  assert.equal(eyeSwipeDirection(-120, -10), "left");
  assert.equal(eyeSwipeDirection(30, 0), null);
  assert.equal(eyeSwipeDirection(120, 200), null);
});

test("a swipe is held while saving, zoomed in, or over typed words", () => {
  const clear = { saving: false, freeText: "", explanation: "", zoom: 1 };
  assert.equal(eyeSwipeHold(clear), null);
  assert.equal(eyeSwipeHold({ ...clear, freeText: "  \n" }), null);
  assert.equal(eyeSwipeHold({ ...clear, freeText: "stop is too tight" }), "typed");
  assert.equal(eyeSwipeHold({ ...clear, explanation: "wick, not body" }), "typed");
  assert.equal(eyeSwipeHold({ ...clear, zoom: 1.4 }), "zoomed");
  assert.equal(eyeSwipeHold({ ...clear, saving: true, freeText: "note" }), "saving");
});
