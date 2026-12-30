import test from "node:test";
import assert from "node:assert/strict";
import { SET_ASIDE_DECKS, readSwipeDeck } from "../swipe/deck-read.ts";
import type { SwipeReadDb, SwipeReadQuery } from "../swipe/deck-read.ts";

type Row = Record<string, unknown>;

/** Tables as arrays, newest deck first. `eq` and `in` really filter, so a wrong column shows up. */
function fakeDb(tables: Record<string, Row[]>, opts: { fail?: string; unsigned?: string } = {}): SwipeReadDb {
  const query = (table: string, rows: Row[]): SwipeReadQuery => {
    const result = opts.fail === table ? { data: null, error: { message: "permission denied" } } : { data: rows, error: null };
    const q = {
      eq: (column: string, value: string) => query(table, rows.filter((row) => row[column] === value)),
      in: (column: string, values: readonly string[]) => query(table, rows.filter((row) => values.includes(row[column] as string))),
      order: () => query(table, rows),
      limit: (count: number) => query(table, rows.slice(0, count)),
      then: (res: (v: typeof result) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(result).then(res, rej),
    };
    return q as unknown as SwipeReadQuery;
  };
  return {
    from: (table) => ({ select: () => query(table, tables[table] ?? []) }),
    storage: {
      from: () => ({
        createSignedUrls: async (paths) => ({
          data: paths.map((path) => path === opts.unsigned ? { path, signedUrl: "", error: "gone" } : { path, signedUrl: `https://pictures/${path}`, error: null }),
          error: null,
        }),
      }),
    },
  };
}

function seeded(decks: { id: string; cards: number; present?: number; answered?: number }[]) {
  const tables: Record<string, Row[]> = { mogmine_swipe_decks: [], mogmine_swipe_cards: [], mogmine_swipe_judgments: [], mogmine_plan_attachments: [] };
  for (const deck of decks) {
    const key = { user_id: "me", deck_id: deck.id, deck_version: "v" };
    tables.mogmine_swipe_decks.push({ ...key, question: "Failed breakout?", card_count: deck.cards });
    for (let i = 0; i < (deck.present ?? deck.cards); i++) {
      const card_id = `c${i}`;
      tables.mogmine_swipe_cards.push({ ...key, card_id, caption: card_id, session_date: null, story: null, attachment_id: `${deck.id}-${i}` });
      tables.mogmine_plan_attachments.push({ id: `${deck.id}-${i}`, storage_path: `me/${deck.id}-${i}.png` });
      if (i < (deck.answered ?? 0)) tables.mogmine_swipe_judgments.push({ ...key, card_id, verdict: "nothing_here", reason: "", judged_at: "2026-12-25T17:00:00Z" });
    }
  }
  return tables;
}

test("reads the deck in card order with a picture link per card and the saved answers", async () => {
  const read = await readSwipeDeck(fakeDb(seeded([{ id: "real", cards: 2, answered: 1 }])), "me");
  assert.equal(read.ok, true);
  if (!read.ok || !read.value) return assert.fail("no deck");
  assert.deepEqual(read.value.deck.cards.map((card) => card.picture.src), ["https://pictures/me/real-0.png", "https://pictures/me/real-1.png"]);
  assert.equal(read.value.deck.question, "Failed breakout?");
  assert.deepEqual(read.value.judgments.map((j) => j.card_id), ["c0"]);
});

test("nothing seeded, or another owner's deck, reads as no deck", async () => {
  for (const db of [fakeDb({}), fakeDb(seeded([{ id: "real", cards: 2 }]))]) {
    const read = await readSwipeDeck(db, "someone-else");
    assert.deepEqual(read, { ok: true, value: null });
  }
});

test("a half-seeded deck is passed over, and an unfinished deck comes before a finished newer one", async () => {
  const half = await readSwipeDeck(fakeDb(seeded([{ id: "half", cards: 3, present: 0 }, { id: "whole", cards: 2 }])), "me");
  assert.equal(half.ok && half.value?.deck.deck_id, "whole");
  const unfinished = await readSwipeDeck(fakeDb(seeded([{ id: "done", cards: 1, answered: 1 }, { id: "open", cards: 2 }])), "me");
  assert.equal(unfinished.ok && unfinished.value?.deck.deck_id, "open");
  const allDone = await readSwipeDeck(fakeDb(seeded([{ id: "newer", cards: 1, answered: 1 }, { id: "older", cards: 1, answered: 1 }])), "me");
  assert.equal(allDone.ok && allDone.value?.deck.deck_id, "newer");
});

test("a failed table read or a picture without a link is an error, never a partial deck", async () => {
  const tables = seeded([{ id: "real", cards: 2 }]);
  for (const db of [fakeDb(tables, { fail: "mogmine_swipe_cards" }), fakeDb(tables, { unsigned: "me/real-1.png" })]) {
    assert.equal((await readSwipeDeck(db, "me")).ok, false);
  }
});

test("a zoomed-out picture comes with its card, and a missing one fails the read", async () => {
  const tables = seeded([{ id: "real", cards: 2 }]);
  tables.mogmine_swipe_cards[0].wide_attachment_id = "far";
  tables.mogmine_plan_attachments.push({ id: "far", storage_path: "me/far.png" });
  const read = await readSwipeDeck(fakeDb(tables), "me");
  if (!read.ok || !read.value) return assert.fail("no deck");
  assert.deepEqual(read.value.deck.cards.map((card) => card.wide?.src), ["https://pictures/me/far.png", undefined]);
  assert.equal((await readSwipeDeck(fakeDb(tables, { unsigned: "me/far.png" }), "me")).ok, false);
});

test("a deck he runs shows only on its own page", async () => {
  const db = fakeDb(seeded([{ id: "manage-v1", cards: 2 }, { id: "calls-v2", cards: 2 }, { id: "yesno-a", cards: 2 }]));
  for (const [kind, id] of [["manage", "manage-v1"], ["place", "calls-v2"], ["swipe", "yesno-a"]] as const) {
    const read = await readSwipeDeck(db, "me", kind);
    assert.equal(read.ok && read.value?.deck.deck_id, id);
  }
});

test("the swiper and the place-the-trade page each get their own kind of deck", async () => {
  const db = fakeDb(seeded([{ id: "calls-v2", cards: 1 }, { id: "yesno-v9", cards: 1 }, { id: "stops-v1", cards: 1 }]));
  const swipe = await readSwipeDeck(db, "me");
  assert.equal(swipe.ok && swipe.value?.deck.deck_id, "yesno-v9");
  const place = await readSwipeDeck(db, "me", "place");
  assert.equal(place.ok && place.value?.deck.deck_id, "calls-v2");
  const many = [...Array.from({ length: 30 }, (_, i) => ({ id: `yesno-v${i}`, cards: 1 })), { id: "calls-v1", cards: 1 }];
  const hidden = await readSwipeDeck(fakeDb(seeded(many)), "me", "place");
  assert.equal(hidden.ok && hidden.value?.deck.deck_id, "calls-v1", "newer decks of the other kind do not hide it");
});

test("a deck set aside for a bad question is never offered, even unfinished and newest", async () => {
  for (const id of SET_ASIDE_DECKS) {
    const read = await readSwipeDeck(fakeDb(seeded([{ id, cards: 2 }, { id: "yesno-next", cards: 2 }])), "me");
    assert.equal(read.ok && read.value?.deck.deck_id, "yesno-next");
  }
});
