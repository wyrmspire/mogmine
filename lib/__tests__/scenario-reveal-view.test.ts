import assert from "node:assert/strict";
import { test } from "node:test";
import { canonicalSha256Hex } from "../scenario/canonical.ts";
import { canonicalSha256 } from "../scenario/persistence.ts";
import { parseRevealReceipt, revealErrorMessage } from "../scenario/reveal-view.ts";

const DECISION = 1_776_696_000_000; // fixture decision_known_at_ms
const bar = (offsetMin: number, close: number) => ({
  epoch_ms: DECISION + offsetMin * 60_000, timeframe_minutes: 5,
  open: close, high: close + 0.5, low: close - 0.5, close, volume: 100,
});
const reveal = {
  decision_id: "dec-1",
  outcome: "target_hit",
  explanation: "price kept going",
  aftermath_bars: [bar(0, 97), bar(5, 95)],
  replay_result: {
    outcome: "target", filled: true, entry_price: 99, exit_price: 95,
    net_points: 3.256, net_r: 1.085333, hold_bars: 2, note: "machine short",
  },
};
const receipt = (over: Record<string, unknown> = {}) => [{
  reveal, reveal_sha256: canonicalSha256(reveal), response_revision: 1, ...over,
}];

test("a sealed reveal parses, aggregates, and its pin verifies in-browser", async () => {
  const view = parseRevealReceipt(receipt(), "dec-1", DECISION);
  assert.ok(view);
  assert.equal(view.responseRevision, 1);
  assert.equal(view.outcome, "target_hit");
  assert.deepEqual(view.aftermath5.map((b) => b.close), [97, 95]);
  assert.equal(view.replay?.netR, 1.085333);
  // Browser WebCrypto pin == the stored pin over the raw sealed object.
  assert.equal(await canonicalSha256Hex(view.reveal), view.revealSha256);
});

test("wrong decision, pre-decision bars, and malformed rows fail closed", () => {
  assert.equal(parseRevealReceipt(receipt(), "dec-2", DECISION), null);
  const early = { ...reveal, aftermath_bars: [bar(-5, 99), bar(0, 97)] };
  assert.equal(parseRevealReceipt(
    [{ reveal: early, reveal_sha256: canonicalSha256(early), response_revision: 1 }],
    "dec-1", DECISION), null);
  const coarse = { ...reveal, aftermath_bars: [{ ...bar(0, 97), timeframe_minutes: 15 }] };
  assert.equal(parseRevealReceipt(
    [{ reveal: coarse, reveal_sha256: canonicalSha256(coarse), response_revision: 1 }],
    "dec-1", DECISION), null);
  assert.equal(parseRevealReceipt(receipt({ response_revision: 0 }), "dec-1", DECISION), null);
  assert.equal(parseRevealReceipt(receipt({ reveal_sha256: "nope" }), "dec-1", DECISION), null);
  assert.equal(parseRevealReceipt([], "dec-1", DECISION), null);
  assert.equal(parseRevealReceipt(null, "dec-1", DECISION), null);
});

test("absent replay fields stay absent; empty aftermath still opens", () => {
  const bare = { decision_id: "dec-1", aftermath_bars: [] };
  const view = parseRevealReceipt(
    [{ reveal: bare, reveal_sha256: canonicalSha256(bare), response_revision: 3 }],
    "dec-1", DECISION);
  assert.ok(view);
  assert.equal(view.outcome, null);
  assert.equal(view.replay, null);
  assert.deepEqual(view.aftermath5, []);
  const partial = { ...reveal, replay_result: { outcome: "no-fill", filled: false } };
  const v2 = parseRevealReceipt(
    [{ reveal: partial, reveal_sha256: canonicalSha256(partial), response_revision: 1 }],
    "dec-1", DECISION);
  assert.equal(v2?.replay?.filled, false);
  assert.equal(v2?.replay?.netPoints, null);
});

test("gate and storage errors surface in plain words", () => {
  assert.match(revealErrorMessage(
    { code: "42501", message: "answer_required: no durable response revision" }),
    /seal stays shut until your answer/);
  assert.match(revealErrorMessage(
    { code: "42501", message: "scenario reveal not found" }), /nothing to reveal/);
  assert.match(revealErrorMessage({ code: "42501", message: "not allowed" }), /isn't yours/);
  assert.match(revealErrorMessage({ code: "PGRST202" }), /storage isn't live yet/);
});
