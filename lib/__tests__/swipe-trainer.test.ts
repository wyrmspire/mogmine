import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SWIPE_VERDICTS, importSwipeDeck } from "../swipe-deck-import.ts";
import {
  SWIPE_REASON_MAX, SWIPE_SETTLE_MS, SWIPE_VERDICT_LABELS, nextSwipeCard, sanitizeSwipeJudgment, sanitizeSwipeJudgments,
  swipeTrainerVerdict, swipeVerdictAllowed,
} from "../swipe-trainer.ts";
import type { SwipeJudgment, SwipeTrainerDeck } from "../swipe-trainer.ts";
import { SWIPE_DEMO_DECK, SWIPE_DEMO_SHAPES, demoCandles, demoPictureSvg } from "../swipe-trainer-demo.ts";
import { createSwipeTrainerStore } from "../swipe-trainer-store.ts";

const picture = { src: "data:,", width: 1, height: 1 };
const deck: SwipeTrainerDeck = {
  deck_id: "d", deck_version: "1", question: "Anything here?",
  cards: ["a", "b", "c"].map((card_id) => ({ card_id, caption: card_id, session_date: null, story: null, picture })),
};
const raw = (over: Record<string, unknown> = {}) => ({
  user_id: "u", deck_id: "d", deck_version: "1", card_id: "a", verdict: "nothing_here", reason: "", judged_at: "2026-12-25T06:00:00Z", ...over,
});

/** A browser with just enough in it for the store. */
function withDevice(run: (device: { data: Map<string, string>; fail: { read: boolean; write: boolean }; storage: (key: string | null) => void }) => void) {
  const data = new Map<string, string>();
  const fail = { read: false, write: false };
  const listeners = new Set<(event: { key: string | null }) => void>();
  const globals = globalThis as unknown as Record<string, unknown>;
  const before = { window: globals.window, localStorage: Object.getOwnPropertyDescriptor(globalThis, "localStorage") };
  globals.window = {
    addEventListener: (_: string, fn: (event: { key: string | null }) => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: (event: { key: string | null }) => void) => listeners.delete(fn),
  };
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: (key: string) => { if (fail.read) throw new Error("blocked"); return data.get(key) ?? null; },
    setItem: (key: string, value: string) => { if (fail.write) throw new Error("full"); data.set(key, value); },
  } });
  try {
    run({ data, fail, storage: (key) => listeners.forEach((fn) => fn({ key })) });
  } finally {
    globals.window = before.window;
    if (before.localStorage) Object.defineProperty(globalThis, "localStorage", before.localStorage);
    else delete globals.localStorage;
  }
}

test("the verdicts are exactly the ones a MogMech deck allows", () => {
  assert.deepEqual(Object.keys(SWIPE_VERDICT_LABELS), [...SWIPE_VERDICTS]);
});

test("a keep needs a reason in words; the other answers carry none", () => {
  assert.equal(sanitizeSwipeJudgment(raw({ verdict: "something_here" }), deck), null);
  assert.equal(sanitizeSwipeJudgment(raw({ verdict: "something_here", reason: "  \n " }), deck), null);
  assert.equal(sanitizeSwipeJudgment(raw({ verdict: "something_here", reason: " swept the low " }), deck)?.reason, "swept the low");
  assert.equal(sanitizeSwipeJudgment(raw({ reason: "words" }), deck), null);
  assert.equal(sanitizeSwipeJudgment(raw({ reason: "not yet" }), deck), null);
  assert.equal(sanitizeSwipeJudgment(raw({ deck_id: "calls-v2", reason: "not yet" }), { ...deck, deck_id: "calls-v2" })?.reason, "not yet");
  assert.equal(sanitizeSwipeJudgment(raw({ verdict: "cant_tell" }), deck)?.verdict, "cant_tell");
  assert.equal(sanitizeSwipeJudgment(raw({ verdict: "something_here", reason: "x".repeat(SWIPE_REASON_MAX + 1) }), deck), null);
});

test("an answer counts only for the exact deck it was given on", () => {
  for (const over of [{ deck_id: "other" }, { deck_version: "2" }, { card_id: "z" }, { user_id: "" }, { verdict: "yes" }, { verdict: "toString" }, { judged_at: "later" }]) {
    assert.equal(sanitizeSwipeJudgment(raw(over), deck), null, JSON.stringify(over));
  }
  const list = sanitizeSwipeJudgments([raw(), raw({ verdict: "cant_tell" }), raw({ user_id: "v" }), null, 7], deck);
  assert.deepEqual(list.map((j) => [j.user_id, j.verdict]), [["u", "nothing_here"], ["v", "nothing_here"]]);
  assert.deepEqual(sanitizeSwipeJudgments({}, deck), []);
});

test("the next card is the first unanswered one, and a finished deck has none", () => {
  const answered = (...ids: string[]) => ids.map((card_id) => sanitizeSwipeJudgment(raw({ card_id }), deck) as SwipeJudgment);
  assert.equal(nextSwipeCard(deck, [])?.card.card_id, "a");
  assert.equal(nextSwipeCard(deck, answered("a", "c"))?.index, 1);
  assert.equal(nextSwipeCard(deck, answered("a", "b", "c")), null);
});

test("a swipe answers only a picture that is on screen, settled, unzoomed and not waiting for words", () => {
  const now = { picture: "ready" as const, reasonOpen: false, zoom: 1, shownForMs: SWIPE_SETTLE_MS };
  assert.equal(swipeTrainerVerdict("right", now), "something_here");
  assert.equal(swipeTrainerVerdict("left", now), "nothing_here");
  assert.equal(swipeTrainerVerdict(null, now), null);
  for (const held of [{ picture: "loading" as const }, { picture: "failed" as const }, { reasonOpen: true }, { zoom: 1.5 }, { shownForMs: SWIPE_SETTLE_MS - 1 }]) {
    assert.equal(swipeTrainerVerdict("right", { ...now, ...held }), null, JSON.stringify(held));
    assert.equal(swipeTrainerVerdict("left", { ...now, ...held }), null, JSON.stringify(held));
  }
  assert.equal(swipeVerdictAllowed("cant_tell", "failed"), true);
  assert.equal(swipeVerdictAllowed("something_here", "failed"), false);
  assert.equal(swipeVerdictAllowed("nothing_here", "loading"), false);
});

test("each card saves one answer, which survives a reload and can be undone", () => {
  withDevice(({ data }) => {
    const store = createSwipeTrainerStore(deck);
    store.subscribe(() => {});
    assert.equal(store.answer({ card_id: "a", verdict: "something_here" }), "invalid");
    assert.equal(data.size, 0);
    assert.equal(store.answer({ card_id: "a", verdict: "something_here", reason: "swept" }), "saved");
    assert.equal(store.answer({ card_id: "a", verdict: "nothing_here" }), "already_answered");
    assert.deepEqual([...data.keys()], [store.key]);

    const reloaded = createSwipeTrainerStore(deck);
    reloaded.subscribe(() => {});
    assert.deepEqual(reloaded.getState().judgments.map((j) => [j.card_id, j.verdict, j.reason]), [["a", "something_here", "swept"]]);
    assert.equal(reloaded.undo("a"), true);
    assert.equal(reloaded.answer({ card_id: "a", verdict: "cant_tell" }), "saved");
    assert.equal(reloaded.getState().judgments.length, 1);
    assert.equal(reloaded.clear(), true);
    assert.deepEqual(reloaded.getState().judgments, []);
  });
});

test("a second tab never overwrites an answer", () => {
  withDevice(({ storage }) => {
    const one = createSwipeTrainerStore(deck);
    const two = createSwipeTrainerStore(deck);
    one.subscribe(() => {});
    two.subscribe(() => {});
    one.answer({ card_id: "a", verdict: "nothing_here" });
    assert.equal(two.getState().judgments.length, 0);
    assert.equal(two.answer({ card_id: "a", verdict: "cant_tell" }), "already_answered");
    assert.equal(two.getState().judgments[0].verdict, "nothing_here");
    two.answer({ card_id: "b", verdict: "cant_tell" });
    storage(one.key);
    assert.deepEqual(one.getState().judgments.map((j) => j.card_id), ["a", "b"]);
  });
});

test("when the device cannot save, the card stays open and nothing already saved is lost", () => {
  withDevice(({ data, fail }) => {
    const store = createSwipeTrainerStore(deck);
    store.subscribe(() => {});
    store.answer({ card_id: "a", verdict: "nothing_here" });
    const before = data.get(store.key);
    fail.write = true;
    assert.equal(store.answer({ card_id: "b", verdict: "nothing_here" }), "not_saved");
    assert.equal(nextSwipeCard(deck, store.getState().judgments)?.card.card_id, "b");
    fail.write = false;
    fail.read = true;
    assert.equal(store.answer({ card_id: "b", verdict: "nothing_here" }), "not_saved");
    assert.equal(store.undo("a"), false);
    assert.equal(data.get(store.key), before);
  });
});

test("the made-up deck draws real candles, says it is made up, and passes the deck importer", async () => {
  for (const shape of SWIPE_DEMO_SHAPES) {
    const candles = demoCandles(shape);
    assert.deepEqual(candles, demoCandles(shape));
    for (const c of candles) {
      assert.ok(c.high >= Math.max(c.open, c.close) && c.low <= Math.min(c.open, c.close));
      for (const price of [c.open, c.high, c.low, c.close]) assert.equal(price * 4, Math.round(price * 4));
    }
    const svg = demoPictureSvg(shape, 380, 400);
    assert.match(svg, /Made-up candles/);
    assert.doesNotMatch(svg, /archived/);
    assert.doesNotMatch(svg, /\bMES\b/);
  }
  const dir = await mkdtemp(path.join(os.tmpdir(), "swipe-demo-"));
  try {
    for (const shape of SWIPE_DEMO_SHAPES) await writeFile(path.join(dir, `${shape.card_id}.svg`), demoPictureSvg(shape, 380, 400));
    await writeFile(path.join(dir, "deck.json"), JSON.stringify({
      deck_id: SWIPE_DEMO_DECK.deck_id, deck_kind: "swipe", question: SWIPE_DEMO_DECK.question, picture_base: "deck_file",
      verdicts: SWIPE_VERDICTS, reason_required_on: "something_here",
      cards: SWIPE_DEMO_DECK.cards.map(({ card_id, caption, story }) => ({ card_id, caption, story, picture: `${card_id}.svg` })),
    }));
    const manifest = await importSwipeDeck(path.join(dir, "deck.json"));
    assert.deepEqual(manifest.cards.map((c) => c.card_id), SWIPE_DEMO_DECK.cards.map((c) => c.card_id));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the trainer never touches Supabase, EYE answers or synced stores", async () => {
  for (const file of ["../swipe-trainer.ts", "../swipe-trainer-store.ts", "../swipe-trainer-demo.ts", "../../components/SwipeTrainer.tsx"]) {
    const source = await readFile(new URL(file, import.meta.url), "utf8");
    const imports = [...source.matchAll(/from "([^"]+)"/g)].map((match) => match[1]);
    assert.deepEqual(imports.filter((name) => /supabase|persistence|store-sync|eye\/(server|client|store)/.test(name)), [], file);
    assert.doesNotMatch(source, /\bfetch\(/, file);
  }
});
