import assert from "node:assert/strict";
import { test } from "node:test";
import type { MemoryEntry } from "../memory.ts";
import { groupMemories } from "../memory-actions.ts";
import { buildSwipeLab, replyToObservation } from "../swipe/lab.ts";
import { isSwipePlan } from "../swipe/lab-tags.ts";
import { readSwipeLabDecks, type SwipeLabDeck } from "../swipe/lab-read.ts";

const AT = "2027-01-01T12:00:00.000Z";
const LATER = "2027-01-01T13:00:00.000Z";
const memory = (id: string, tags: string[], over: Partial<MemoryEntry> = {}): MemoryEntry => ({
  id, user_id: "u", kind: "observation", title: `title ${id}`, body: `body ${id}`, scope: {}, status: "candidate", evidence: [],
  provenance: { source: "agent", at: AT }, version: 1, tags, created_at: AT, updated_at: AT, ...over,
});
const deck = (deck_id: string, answered: number, over: Partial<SwipeLabDeck> = {}): SwipeLabDeck =>
  ({ deck_id, question: "Take it?", kind: "swipe", card_count: 10, answered, created_at: AT, next: false, ...over });
const campaign = memory("c", ["swipe-campaign", "campaign:stops", "deck:d1", "type:stop"]);

test("a campaign gathers its decks, and its state follows how far they got", () => {
  const state = (answered: number) => buildSwipeLab([campaign], [deck("d1", answered)]).campaigns[0].state;
  assert.deepEqual([state(0), state(3), state(10)], ["waiting", "started", "finished"]);
  assert.equal(buildSwipeLab([campaign], []).campaigns[0].state, "planned");
  const lab = buildSwipeLab([campaign], [deck("d1", 10), deck("d2", 0)]);
  assert.deepEqual(lab.otherDecks.map((d) => d.deck_id), ["d2"]);
});

test("an observation is held back while any deck it touches is unfinished", () => {
  const seen = memory("o", ["swipe-observation", "campaign:stops", "cards:42"]);
  const open = buildSwipeLab([campaign, seen], [deck("d1", 9)]).campaigns[0];
  assert.deepEqual([open.observations.length, open.held], [0, 1]);
  const finished = buildSwipeLab([campaign, seen], [deck("d1", 10)]).campaigns[0];
  assert.deepEqual([finished.observations[0].cards, finished.held], [42, 0]);
  // Its own deck counts too, even when the campaign does not list it.
  const other = memory("o2", ["swipe-observation", "campaign:stops", "deck:d9"]);
  assert.equal(buildSwipeLab([campaign, other], [deck("d1", 10), deck("d9", 1)]).campaigns[0].held, 1);
});

test("a named deck that is not in the list holds the observation back", () => {
  const held = (tags: string[], decks: SwipeLabDeck[]) => {
    const lab = buildSwipeLab([campaign, memory("o", ["swipe-observation", "campaign:stops", ...tags])], decks).campaigns[0];
    return [lab.observations.length, lab.held];
  };
  assert.deepEqual(held(["deck:gone"], [deck("d1", 10)]), [0, 1]);
  assert.deepEqual(held([], []), [0, 1]); // the campaign's own deck is the missing one
  assert.deepEqual(held(["deck:d1"], [deck("d1", 10)]), [1, 0]);
});

test("his three replies are kept, and depends stays open with his words", () => {
  const seen = memory("o", ["swipe-observation", "campaign:stops"]);
  const replied = (reply: "me" | "depends" | "wrong", words?: string) => {
    const result = replyToObservation(seen, reply, LATER, words);
    assert.ok(result.ok);
    return { entry: result.value, reply: buildSwipeLab([campaign, result.value], [deck("d1", 10)]).campaigns[0].observations[0].reply };
  };
  assert.equal(replied("me").reply, "me");
  assert.equal(replied("wrong").reply, "wrong");
  const depends = replied("depends", " only after lunch ");
  assert.equal(depends.reply, "depends");
  assert.equal(depends.entry.status, "candidate");
  assert.match(depends.entry.body, /^body o\n\nIt depends: only after lunch$/);
});

test("an agent's own confirmation is not his reply", () => {
  const byAgent = memory("o", ["swipe-observation", "campaign:stops"], { status: "confirmed", confirmed_by: "agent", confirmed_at: AT });
  assert.equal(buildSwipeLab([campaign, byAgent], [deck("d1", 10)]).campaigns[0].observations[0].reply, null);
});

test("an idea he says yes to joins the wave, and leaves it once a campaign builds it", () => {
  const idea = memory("i", ["swipe-idea", "type:better-of-two", "by:loki"], { kind: "hypothesis" });
  const waiting = buildSwipeLab([idea], []);
  assert.deepEqual([waiting.ideas[0].by, waiting.ideas[0].types, waiting.wave.length], ["loki", ["Better of two"], 0]);
  const yes = { ...idea, status: "confirmed" as const, confirmed_by: "trader" as const, confirmed_at: LATER };
  const wave = buildSwipeLab([yes], []);
  assert.deepEqual([wave.ideas.length, wave.wave.length], [0, 1]);
  const builder = memory("c2", ["swipe-campaign", "campaign:two", "idea:i"]);
  assert.equal(buildSwipeLab([yes, builder], []).wave.length, 0);
  assert.equal(buildSwipeLab([{ ...idea, status: "rejected" }], []).ideas.length, 0);
});

test("a type counts as used once a deck asks it", () => {
  const used = (decks: SwipeLabDeck[]) => buildSwipeLab([campaign], decks).types.filter((type) => type.used).map((type) => type.label);
  assert.deepEqual(used([]), []);
  assert.deepEqual(used([deck("d1", 0), deck("p", 0, { kind: "place" })]), ["Set the entry, stop and target", "Where the stop goes"]);
});

test("campaigns and ideas stay off the Memory page and the Inbox count; observations do not", () => {
  const list = groupMemories([campaign, memory("i", ["swipe-idea"]), memory("o", ["swipe-observation"])]);
  assert.deepEqual(list.review.map((entry) => entry.id), ["o"]);
  assert.deepEqual([campaign, memory("i", ["swipe-idea"]), memory("o", ["swipe-observation"]), {}].map(isSwipePlan), [true, true, false, false]);
});

function fakeDb(tables: Record<string, Record<string, unknown>[]>, broken?: string) {
  return { from: (table: string) => ({ select: () => {
    let rows = tables[table] ?? [];
    const query = {
      eq(column: string, value: string) { rows = rows.filter((row) => row[column] === value); return query; },
      in: () => query, order: () => query, limit: () => query,
      then: (resolve: (value: unknown) => unknown) => Promise.resolve(table === broken ? { data: null, error: { message: "down" } } : { data: rows, error: null }).then(resolve),
    };
    return query;
  } }) } as unknown as Parameters<typeof readSwipeLabDecks>[0];
}
const row = (deck_id: string, n: number) => ({ user_id: "u", deck_id, deck_version: "v", question: "Take it?", card_count: n, created_at: AT });
const cards = (deck_id: string, n: number) => Array.from({ length: n }, (_, i) => ({ user_id: "u", deck_id, deck_version: "v", card_id: `${i}` }));

test("the deck list counts answers, skips half-loaded decks, and names the one that opens next", async () => {
  const db = fakeDb({
    mogmine_swipe_decks: [row("yesno-c", 2), row("yesno-b", 3), row("yesno-a", 2), row("yesno-half", 5)],
    mogmine_swipe_cards: [...cards("yesno-c", 2), ...cards("yesno-b", 3), ...cards("yesno-a", 2), ...cards("yesno-half", 4)],
    mogmine_swipe_judgments: [...cards("yesno-c", 2), ...cards("yesno-b", 1)],
  });
  const read = await readSwipeLabDecks(db, "u");
  assert.ok(read.ok);
  assert.deepEqual(read.value.map((d) => [d.deck_id, d.answered, d.next]), [["yesno-c", 2, false], ["yesno-b", 1, true], ["yesno-a", 0, false]]);
});

test("a failed count is an error, never a deck with no answers", async () => {
  const tables = { mogmine_swipe_decks: [row("yesno-a", 2)], mogmine_swipe_cards: cards("yesno-a", 2) };
  assert.equal((await readSwipeLabDecks(fakeDb(tables, "mogmine_swipe_judgments"), "u")).ok, false);
});
