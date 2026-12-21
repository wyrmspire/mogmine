import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { importSwipeDeck } from "../swipe-deck-import.ts";

async function fixture(cards: unknown[], over: Record<string, unknown> = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "swipe-deck-"));
  await mkdir(path.join(dir, "pics"));
  await writeFile(path.join(dir, "pics", "a.png"), Buffer.from("fake-png-a"));
  const deck = {
    deck_id: "test-deck-v1",
    deck_kind: "swipe",
    picture_base: "deck_file",
    question: "Does this look like the start of one of our setups?",
    verdicts: ["something_here", "nothing_here", "cant_tell"],
    reason_required_on: "something_here",
    cards,
    ...over,
  };
  const file = path.join(dir, "deck.json");
  await writeFile(file, JSON.stringify(deck));
  return file;
}

const card = (over: Record<string, unknown> = {}) => ({
  card_id: "c1", picture: "pics/a.png", caption: "The hour before.", session_date: "2026-01-26", ...over,
});

test("imports a valid deck and digests its picture", async () => {
  const m = await importSwipeDeck(await fixture([card()]));
  assert.equal(m.deck_id, "test-deck-v1");
  assert.equal(m.cards.length, 1);
  assert.equal(m.cards[0].picture_byte_size, 10);
  assert.match(m.cards[0].picture_sha256, /^[0-9a-f]{64}$/);
});

test("refuses a leak field on a card", async () => {
  await assert.rejects(importSwipeDeck(await fixture([card({ direction: "long" })])), /forbidden outcome field/);
});

test("refuses a story that leaks the answer", async () => {
  await assert.rejects(
    importSwipeDeck(await fixture([card({ story: "Price drifted up and then it rallied hard." })])),
    /leaks the answer/,
  );
});

test("refuses an unstated picture base", async () => {
  await assert.rejects(importSwipeDeck(await fixture([card()], { picture_base: "repo_root" })), /picture_base/);
});

test("refuses a picture that does not resolve from the deck file", async () => {
  await assert.rejects(importSwipeDeck(await fixture([card({ picture: "pics/missing.png" })])), /not resolvable/);
});

test("refuses changed verdicts", async () => {
  await assert.rejects(
    importSwipeDeck(await fixture([card()], { verdicts: ["yes", "no"] })),
    /verdicts/,
  );
});
