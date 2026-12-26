import test from "node:test";
import assert from "node:assert/strict";
import { computeDeckVersion } from "../swipe-deck-import.ts";
// @ts-expect-error — plain .mjs script with no types
import { computeDeckVersion as seedVersion } from "../../scripts/swipe-deck-seed.mjs";
import type { SwipeDeckImportManifest } from "../swipe-deck-import.ts";

const manifest = (over: Partial<SwipeDeckImportManifest> = {}): Omit<SwipeDeckImportManifest, "deck_version"> => ({
  deck_id: "real-deck-1",
  deck_kind: "swipe",
  question: "Does this look like the start of one of our setups?",
  verdicts: ["something_here", "nothing_here", "cant_tell"],
  reason_required_on: "something_here",
  cards: [
    { card_id: "c1", caption: "The hour before.", session_date: "2026-01-26", story: null, picture_file: "a.png", picture_sha256: "a".repeat(64), picture_byte_size: 10 },
    { card_id: "c2", caption: "At the open.", session_date: null, story: "Price sat at the edge.", picture_file: "b.png", picture_sha256: "b".repeat(64), picture_byte_size: 12 },
  ],
  ...over,
});

test("deck version is a 64-char lowercase hex hash", () => {
  assert.match(computeDeckVersion(manifest()), /^[0-9a-f]{64}$/);
});

test("deck version is deterministic for the same manifest", () => {
  assert.equal(computeDeckVersion(manifest()), computeDeckVersion(manifest()));
});

test("reordering cards changes the deck version", () => {
  const m = manifest();
  const reordered = manifest({ cards: [m.cards[1], m.cards[0]] });
  assert.notEqual(computeDeckVersion(m), computeDeckVersion(reordered));
});

test("changing a picture hash changes the deck version", () => {
  const m = manifest();
  const changed = manifest({ cards: [{ ...m.cards[0], picture_sha256: "c".repeat(64) }, m.cards[1]] });
  assert.notEqual(computeDeckVersion(m), computeDeckVersion(changed));
});

test("changing the question changes the deck version", () => {
  assert.notEqual(computeDeckVersion(manifest()), computeDeckVersion(manifest({ question: "A different question?" })));
});

test("a zoomed-out picture changes the version, a deck without one keeps its old version, and the seed script agrees", () => {
  const m = manifest();
  const wide = manifest({ cards: [{ ...m.cards[0], wide_picture_sha256: "d".repeat(64) }, m.cards[1]] });
  assert.notEqual(computeDeckVersion(m), computeDeckVersion(wide));
  for (const deck of [m, wide]) assert.equal(seedVersion(deck), computeDeckVersion(deck));
  assert.equal(computeDeckVersion(m), "1339e720a30d53d069e86c470620421e33b99905f4620c258d2550568c73d637");
});
