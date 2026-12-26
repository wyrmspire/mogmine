import test from "node:test";
import assert from "node:assert/strict";
import { parseSwipeJudgmentInput, saveSwipeJudgment, swipeDeckExists } from "../swipe/server.ts";
import type { SwipeDb, SwipeDbError, SwipeQuery } from "../swipe/server.ts";

const VERSION = "a".repeat(64);
const good = { deck_id: "real-deck-1", deck_version: VERSION, card_id: "c1", verdict: "nothing_here" };

test("parses a plain judgment", () => {
  const parsed = parseSwipeJudgmentInput(good);
  assert.equal(parsed.ok, true);
});

test("a 'something here' answer needs a reason, and only it may carry one", () => {
  assert.equal(parseSwipeJudgmentInput({ ...good, verdict: "something_here" }).ok, false);
  assert.equal(parseSwipeJudgmentInput({ ...good, verdict: "something_here", reason: "Clean edge." }).ok, true);
  assert.equal(parseSwipeJudgmentInput({ ...good, reason: "why" }).ok, false);
  const pass = { ...good, deck_id: "calls-v2", verdict: "nothing_here" };
  for (const reason of ["", "nothing here", "not yet", "no room"]) assert.equal(parseSwipeJudgmentInput({ ...pass, reason }).ok, true, reason);
  assert.equal(parseSwipeJudgmentInput({ ...pass, reason: "why" }).ok, false);
  assert.equal(parseSwipeJudgmentInput({ ...pass, verdict: "cant_tell", reason: "not yet" }).ok, false);
  assert.equal(parseSwipeJudgmentInput({ ...pass, deck_id: "moves-v1", reason: "not yet" }).ok, false);
});

test("demo wall: made-up deck and card ids are refused before any table access", () => {
  const deck = parseSwipeJudgmentInput({ ...good, deck_id: "demo-deck" });
  assert.equal(deck.ok, false);
  if (!deck.ok) assert.equal(deck.code, "demo_deck");
  const card = parseSwipeJudgmentInput({ ...good, card_id: "demo-01" });
  assert.equal(card.ok, false);
  if (!card.ok) assert.equal(card.code, "demo_card");
});

test("a non-hash deck version is refused", () => {
  assert.equal(parseSwipeJudgmentInput({ ...good, deck_version: "demo-v1" }).ok, false);
});

interface FakeOpts { cardFound?: boolean; insertError?: SwipeDbError | null }
function fakeDb(opts: FakeOpts = {}): { db: SwipeDb; inserted: Record<string, unknown>[] } {
  const inserted: Record<string, unknown>[] = [];
  const query = (data: unknown): SwipeQuery => {
    const q = {
      eq: () => q,
      maybeSingle: async () => ({ data, error: null }),
      then: (res: (v: { data: unknown; error: SwipeDbError | null }) => unknown, rej?: (e: unknown) => unknown) =>
        Promise.resolve({ data, error: null }).then(res, rej),
    };
    return q as unknown as SwipeQuery;
  };
  const db: SwipeDb = {
    from(_table: string) {
      return {
        select: () => query(opts.cardFound === false ? null : { card_id: "c1" }),
        insert: async (row: Record<string, unknown>) => {
          inserted.push(row);
          return { data: null, error: opts.insertError ?? null };
        },
        delete: () => query(null),
      };
    },
  };
  return { db, inserted };
}

test("saves a judgment when the card exists in the durable store", async () => {
  const { db, inserted } = fakeDb();
  const parsed = parseSwipeJudgmentInput({ ...good, verdict: "something_here", reason: "Clean edge." });
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  const saved = await saveSwipeJudgment(db, "user-1", parsed.value);
  assert.equal(saved.ok, true);
  assert.equal(inserted.length, 1);
  assert.equal(inserted[0].user_id, "user-1");
  assert.equal(inserted[0].card_id, "c1");
});

test("no card row, no judgment: an unseeded card is a 404", async () => {
  const { db, inserted } = fakeDb({ cardFound: false });
  const parsed = parseSwipeJudgmentInput(good);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  const saved = await saveSwipeJudgment(db, "user-1", parsed.value);
  assert.equal(saved.ok, false);
  if (!saved.ok) { assert.equal(saved.status, 404); assert.equal(saved.code, "card_not_found"); }
  assert.equal(inserted.length, 0);
});

test("a duplicate answer maps to already_answered (409)", async () => {
  const { db } = fakeDb({ insertError: { code: "23505", message: "duplicate key" } });
  const parsed = parseSwipeJudgmentInput(good);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  const saved = await saveSwipeJudgment(db, "user-1", parsed.value);
  assert.equal(saved.ok, false);
  if (!saved.ok) { assert.equal(saved.status, 409); assert.equal(saved.code, "already_answered"); }
});

test("swipeDeckExists finds the deck row behind an attachment owner id", async () => {
  const { db } = fakeDb();
  assert.equal(await swipeDeckExists(db, `real-deck-1:${VERSION}`), true);
});

test("swipeDeckExists reads a missing deck, a malformed owner id and a lookup error as no deck", async () => {
  const missing = fakeDb({ cardFound: false });
  assert.equal(await swipeDeckExists(missing.db, `real-deck-1:${VERSION}`), false);
  const { db } = fakeDb();
  assert.equal(await swipeDeckExists(db, "no-version-separator"), false);
  assert.equal(await swipeDeckExists(db, "real-deck-1:not-a-hash"), false);
  const errDb: SwipeDb = {
    from() {
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: null, error: { message: "missing table" } }),
            }),
          }),
        }) as unknown as SwipeQuery,
        insert: async () => ({ data: null, error: null }),
        delete: () => { throw new Error("unused"); },
      };
    },
  };
  assert.equal(await swipeDeckExists(errDb, `real-deck-1:${VERSION}`), false);
});
