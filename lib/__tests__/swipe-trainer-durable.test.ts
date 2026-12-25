import test from "node:test";
import assert from "node:assert/strict";
import { createDurableSwipeStore, openSwipeSource } from "../swipe-trainer-durable.ts";
import type { SwipeSend } from "../swipe-trainer-durable.ts";
import type { SwipeTrainerDeck } from "../swipe-trainer.ts";

const deck: SwipeTrainerDeck = {
  deck_id: "real", deck_version: "a".repeat(64), question: "Failed breakout?",
  cards: ["c0", "c1"].map((card_id) => ({ card_id, caption: card_id, session_date: null, story: null, picture: { src: "data:," } })),
};
const kept = { user_id: "me", deck_id: "real", deck_version: deck.deck_version, card_id: "c0", verdict: "cant_tell", reason: "", judged_at: "2026-12-25T17:00:00Z" };

/** Replies in turn; an Error is a request that never came back. */
function sender(...replies: ({ status: number; body?: unknown } | Error)[]) {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const send: SwipeSend = async (method, path, body) => {
    calls.push({ method, path, body });
    const reply = replies.shift() ?? new Error("unexpected request");
    if (reply instanceof Error) throw reply;
    return { status: reply.status, body: reply.body ?? null };
  };
  return { send, calls };
}

test("an answer counts only after the durable store accepts it", async () => {
  const { send, calls } = sender({ status: 503 }, new Error("offline"), { status: 200 });
  const store = createDurableSwipeStore(deck, [], "me", send);
  const answer = { card_id: "c0", verdict: "something_here" as const, reason: " swept the low " };
  assert.equal(await store.answer(answer), "not_saved");
  assert.equal(await store.answer(answer), "not_saved");
  assert.equal(store.getState().judgments.length, 0);
  assert.equal(await store.answer(answer), "saved");
  assert.equal(store.getState().judgments.length, 1);
  assert.deepEqual(calls[2], { method: "POST", path: "/api/v1/swipe/judgments",
    body: { deck_id: "real", deck_version: deck.deck_version, card_id: "c0", verdict: "something_here", reason: "swept the low" } });
});

test("a broken answer is never sent", async () => {
  const { send, calls } = sender();
  const store = createDurableSwipeStore(deck, [], "me", send);
  assert.equal(await store.answer({ card_id: "c0", verdict: "something_here", reason: " " }), "invalid");
  assert.equal(calls.length, 0);
});

test("a card answered elsewhere shows the answer that was kept", async () => {
  const { send } = sender({ status: 409 }, { status: 200, body: { data: { deck, judgments: [kept] } } });
  const store = createDurableSwipeStore(deck, [], "me", send);
  assert.equal(await store.answer({ card_id: "c0", verdict: "nothing_here" }), "already_answered");
  assert.equal(store.getState().judgments[0].verdict, "cant_tell");
});

test("undo removes the answer only when the durable store did", async () => {
  const { send } = sender({ status: 503 }, { status: 200 });
  const store = createDurableSwipeStore(deck, [kept], "me", send);
  assert.equal(await store.undo("c0"), false);
  assert.equal(store.getState().judgments.length, 1);
  assert.equal(await store.undo("c0"), true);
  assert.equal(store.getState().judgments.length, 0);
});

test("signed out or unseeded shows the made-up deck; a failed read says so and does not", async () => {
  assert.deepEqual(await openSwipeSource(null, sender().send), { kind: "demo", signedIn: false });
  assert.deepEqual(await openSwipeSource("me", sender({ status: 200, body: { data: null } }).send), { kind: "demo", signedIn: true });
  assert.equal((await openSwipeSource("me", sender({ status: 503 }).send)).kind, "error");
  assert.equal((await openSwipeSource("me", sender(new Error("offline")).send)).kind, "error");
  const real = await openSwipeSource("me", sender({ status: 200, body: { data: { deck, judgments: [kept] } } }).send);
  assert.equal(real.kind, "real");
  if (real.kind === "real") assert.equal(real.store.getState().judgments.length, 1);
});
