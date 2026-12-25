import test from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error — plain .mjs script with no types; the assertions below cover its shape
import { isFinished, readAnswers, supabaseGet } from "../../scripts/swipe-judgments-export.mjs";

const V1 = "a".repeat(64), V2 = "b".repeat(64);
type Row = Record<string, unknown>;

/** Filters rows the way the database would, on the `eq.` values it is sent. */
function database(tables: Record<string, Row[]>) {
  return async (table: string, query: Record<string, string>) =>
    tables[table].filter((row) => Object.entries(query).every(([k, v]) => !v.startsWith("eq.") || String(row[k]) === v.slice(3)));
}

function deck(answered: string[], { versions = [V1], count = 3 } = {}) {
  const mine = { user_id: "me", deck_id: "d", deck_version: V1 };
  return database({
    mogmine_swipe_decks: versions.map((deck_version) => ({ ...mine, deck_version, card_count: count })),
    mogmine_swipe_cards: ["c1", "c2", "c3"].map((card_id) => ({ ...mine, card_id })),
    mogmine_swipe_judgments: [
      ...answered.map((card_id) => ({ ...mine, card_id, verdict: "nothing_here", reason: "" })),
      { ...mine, user_id: "somebody else", card_id: "c1", verdict: "something_here", reason: "not mine" },
      { ...mine, deck_version: V2, card_id: "c2", verdict: "something_here", reason: "another version" },
    ],
  });
}
const ask = { userId: "me", deckId: "d" };

test("reads only this owner's answers to this version, in card order", async () => {
  const answers = await readAnswers(deck(["c3", "c1", "c2"]), ask);
  assert.deepEqual(answers.judgments.map((j: Row) => [j.card_id, j.verdict]), [["c1", "nothing_here"], ["c2", "nothing_here"], ["c3", "nothing_here"]]);
  assert.equal(answers.deck_version, V1);
  assert.equal(isFinished(answers), true);
});

test("a deck with a card left is not finished", async () => {
  assert.equal(isFinished(await readAnswers(deck(["c1", "c2"]), ask)), false);
});

test("two versions of a deck are never mixed or guessed between", async () => {
  const two = deck(["c1"], { versions: [V1, V2] });
  await assert.rejects(readAnswers(two, ask), /2 versions; pass --version/);
  assert.equal((await readAnswers(two, { ...ask, version: V1 })).judgments.length, 1);
});

test("an unknown deck and a half-seeded deck are refused", async () => {
  await assert.rejects(readAnswers(deck([]), { ...ask, deckId: "other" }), /no deck 'other'/);
  await assert.rejects(readAnswers(deck([], { count: 4 }), ask), /seed did not finish/);
});

test("only ever reads, never asks for the owner's id, and keeps the key out of errors", async () => {
  const calls: { url: string; init?: RequestInit }[] = [];
  const get = supabaseGet("https://db.example", "secret-key", async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return new Response("[]", { status: calls.length > 1 ? 500 : 200 });
  });
  await get("mogmine_swipe_judgments", { select: "card_id", deck_id: "eq.d" });
  assert.equal(calls[0].url, "https://db.example/rest/v1/mogmine_swipe_judgments?select=card_id&deck_id=eq.d");
  assert.equal(calls[0].init?.method ?? "GET", "GET");
  await assert.rejects(get("mogmine_swipe_cards", {}), (e: Error) => !e.message.includes("secret-key"));
});
