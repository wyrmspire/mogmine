import assert from "node:assert/strict";
import { test } from "node:test";
import { pngText, readManageCard } from "../manage-card.ts";
import { MANAGE_COST, MAX_MOVES, advance, manageReason, moveProblem, parseManageReason, readInProgress, runRules, runTrade, sessionSummary, withMove } from "../manage-trade.ts";
import type { ManageAnswer, Move, Plan, Tape } from "../manage-trade.ts";
import { swipeReasonAllowed } from "../swipe-reason.ts";
import { readDeckKind } from "../swipe/deck-read.ts";
import type { Candle } from "../trades.ts";

/** Minutes as [open, high, low, close]. */
const tape = (last: number, ...rows: [number, number, number, number][]): Tape => ({ last, minutes: rows.map(([open, high, low, close], i): Candle => ({ time: i * 60_000, open, high, low, close, volume: 1 })) });
const flat = (price: number, n: number) => Array.from({ length: n }, (): [number, number, number, number] => [price, price + 0.5, price - 0.5, price]);
const LONG: Plan = { side: "long", entry: 100, stop: 90, target: 115 };
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
const run = (t: Tape, plan: Plan, moves: Move[] = [], shown = t.minutes.length) => runTrade(t, plan, moves, shown);

test("a target pays its reward less the cost, and a short mirrors a long", () => {
  const up = run(tape(100, ...flat(100, 4), [100, 116, 99, 114]), LONG);
  assert.equal(up.ending, "target");
  near(up.banked, 1.5 - MANAGE_COST / 10);
  const down = run(tape(100, ...flat(100, 4), [100, 101, 84, 86]), { side: "short", entry: 100, stop: 110, target: 85 });
  near(down.banked, up.banked);
});

test("a minute that holds both counts as the stop, and a gap fills at the worse open", () => {
  assert.equal(run(tape(100, [100, 120, 85, 110]), LONG).ending, "stop");
  near(run(tape(100, [86, 88, 85, 87]), LONG).banked, -1.4 - MANAGE_COST / 10);
});

test("a waiting order fills when price trades it, and is gone once price reaches the target without him", () => {
  const plan: Plan = { side: "long", entry: 98, stop: 90, target: 110 };
  const filled = run(tape(100, ...flat(100, 2), [99, 99, 97, 98], ...flat(99, 2)), plan);
  assert.deepEqual([filled.ending, filled.filled], ["flat", 2]);
  assert.equal(run(tape(100, ...flat(100, 2), [105, 111, 104, 110], [98, 98, 97, 98]), plan).ending, "not_filled");
  assert.equal(run(tape(100, [99, 111, 89, 100]), plan).ending, "stop", "only the stop counts in the minute it fills");
  assert.equal(run(tape(100, ...flat(100, 5)), plan, [{ at: 3, do: "cancel" }]).ending, "cancelled");
});

test("a move counts from the next minute, never the one just shown", () => {
  const day = tape(100, [100, 106, 99, 105], [105, 106, 99, 104], ...flat(104, 3));
  assert.equal(run(day, LONG, [{ at: 1, do: "stop", price: 100 }]).ending, "stop");
  near(run(day, LONG, [{ at: 1, do: "stop", price: 100 }]).banked, -MANAGE_COST / 10);
  assert.equal(run(day, LONG, [{ at: 2, do: "stop", price: 100 }]).ending, "flat");
});

test("half and out sell at the last price shown, and costs are charged once over the whole trade", () => {
  const day = tape(100, [100, 106, 99, 105], [105, 109, 104, 108], ...flat(108, 3));
  const got = run(day, LONG, [{ at: 1, do: "half" }, { at: 1, do: "half" }, { at: 2, do: "out" }]);
  assert.deepEqual(got.exits, [{ minute: 1, price: 105, share: 0.5 }, { minute: 2, price: 108, share: 0.5 }]);
  near(got.banked, 0.65 - MANAGE_COST / 10);
  const midway = run(day, LONG, [{ at: 1, do: "half" }], 2);
  assert.equal(midway.status, "open");
  near(midway.banked + midway.open, (0.5 * (5 - MANAGE_COST) + 0.5 * 8) / 10);
});

test("what he sees never depends on a later minute", () => {
  const seen = tape(100, ...flat(101, 10)), other = { last: 100, minutes: [...seen.minutes, ...tape(0, [101, 200, 1, 50]).minutes] }, more = { last: 100, minutes: [...seen.minutes, ...tape(0, ...flat(101, 9)).minutes] };
  assert.deepEqual(runTrade(other, LONG, [], 10), runTrade(more, LONG, [], 10));
});

test("a skip stops at the first 1R and at the end of the trade", () => {
  const day = tape(100, ...flat(101, 5), [101, 110.5, 101, 109], ...flat(109, 14), [109, 116, 109, 115], ...flat(115, 9));
  assert.equal(advance(day, LONG, [], 0, 3), 10);
  assert.equal(advance(day, LONG, [], 10, 3), 25, "only the first time");
  assert.equal(advance(tape(100, ...flat(101, 7)), LONG, [], 0, 3), 7);
});

test("the fixed rules use his entry and first stop, and none of his moves", () => {
  // Up 1.5R without the target, back to the entry, then away.
  const day = tape(100, [100, 114.5, 100, 114], [114, 114, 99, 100], ...flat(112, 3));
  const rules = runRules(day, LONG)!;
  near(rules.alone, 1.2 - MANAGE_COST / 10);
  near(rules.breakeven, -MANAGE_COST / 10);
  near(rules.trail, 0.5 - MANAGE_COST / 10);
  assert.equal(runRules(tape(100, ...flat(100, 5)), { ...LONG, entry: 95 }), null);
});

test("a stop or target price has already passed is refused", () => {
  assert.match(moveProblem(LONG, "stop", 101, 100)!, /past that stop/);
  assert.match(moveProblem(LONG, "target", 100, 100)!, /past that target/);
  assert.equal(moveProblem({ ...LONG, side: "short" }, "stop", 101, 100), null);
});

const answer: ManageAnswer = {
  plan: LONG, own: { stop: false, target: true }, moves: [{ at: 5, do: "stop", price: 95.25 }, { at: 10, do: "half" }, { at: 15, do: "out" }], ending: "out", shown: 15,
  r: 0.123, best: 1.2, worst: -0.3, rules: { alone: 1, breakeven: -0.074, trail: 0.5 }, seconds: [12, 40], seen: 3, words: "swept the low",
};

test("a saved trade reads back the same, and always fits", () => {
  assert.deepEqual(parseManageReason(manageReason(answer)), answer);
  let moves: Move[] = [];
  for (let i = 0; i < MAX_MOVES; i++) moves = withMove(moves, { at: 100 + i, do: "stop", price: 7000.25 + i });
  assert.ok(manageReason({ ...answer, moves, words: "x".repeat(300) }).length < 2000);
  assert.equal(withMove([{ at: 5, do: "stop", price: 95 }], { at: 5, do: "stop", price: 96 }).length, 1);
});

test("only a whole trade or a listed pass can be saved on a manage deck", () => {
  const deck = { deck_id: "manage-v1" };
  assert.ok(swipeReasonAllowed(deck, "something_here", manageReason(answer)));
  assert.ok(swipeReasonAllowed(deck, "nothing_here", "not yet"));
  for (const bad of ["", "take long entry 1 stop 2 target 3", "manage {}", manageReason(answer).replace('"stop":90', '"stop":120'), manageReason(answer).replace('"own":[0,1]', '"own":[0,2]')]) assert.ok(!swipeReasonAllowed(deck, "something_here", bad), bad);
  assert.ok(!swipeReasonAllowed(deck, "nothing_here", "because"));
  assert.equal(readDeckKind("manage"), "manage");
  assert.equal(readDeckKind("other"), "swipe");
});

test("a reload picks up the same trade at the same candle, and bad storage is ignored", () => {
  const now = { plan: LONG, own: { stop: true, target: false }, moves: answer.moves, shown: 15, seconds: [3, 4] as [number, number], words: "" };
  assert.deepEqual(readInProgress(JSON.stringify(now)), now);
  for (const bad of [null, "{", "{}", JSON.stringify({ ...now, shown: -1 })]) assert.equal(readInProgress(bad), null);
});

test("a sitting averages only trades that filled", () => {
  const sum = sessionSummary([answer, { ...answer, r: 0.323 }, { ...answer, ending: "not_filled", rules: null, r: 0 }]);
  assert.equal(sum.trades, 2);
  near(sum.yours, 0.223);
  near(sum.rules.alone, 1);
});

test("the candles are read out of the picture, and a day with a hole is refused", () => {
  const text = JSON.stringify({
    v: 1, at: 1_770_000_000_000, levels: [{ price: 99, label: "ONL", role: "neutral" }],
    candles: Array.from({ length: 60 }, (_, i) => [(i - 60) * 5, 100, 101, 99, 100, 5]), minutes: Array.from({ length: 30 }, (_, i) => [i, 100, 101, 99, 100, 1]),
  });
  const chunk = (kind: string, body: string) => {
    const out = new Uint8Array(12 + body.length);
    new DataView(out.buffer).setUint32(0, body.length);
    [...kind, ...body].forEach((c, i) => { out[4 + i] = c.charCodeAt(0); });
    return out;
  };
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, ...chunk("IHDR", "x".repeat(13)), ...chunk("tEXt", `Other\0no`), ...chunk("tEXt", `mogmine-bars\0${text}`), ...chunk("IEND", "")]);
  assert.equal(pngText(png, "mogmine-bars"), text);
  assert.equal(pngText(png.subarray(0, 200), "mogmine-bars"), null);
  assert.equal(readManageCard(text)!.minutes.length, 30);
  assert.equal(readManageCard(text.replace("[7,100", "[8,100")), null);
  assert.equal(readManageCard("{"), null);
});
