import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-ignore - plain .mjs seed script, exported helpers only (main is guarded)
import { parseSeedDelayMs, backoffMs, isRateLimitError, isAlreadyExistsError, withRateLimitRetry } from "../../scripts/swipe-deck-seed.mjs";

test("seed pacing dial: default, explicit, zero, and bad values", () => {
  assert.equal(parseSeedDelayMs(undefined), 1100);
  assert.equal(parseSeedDelayMs(""), 1100);
  assert.equal(parseSeedDelayMs("250"), 250);
  assert.equal(parseSeedDelayMs("0"), 0);
  assert.throws(() => parseSeedDelayMs("-5"), /SEED_DELAY_MS/);
  assert.throws(() => parseSeedDelayMs("fast"), /SEED_DELAY_MS/);
});

test("backoff doubles and caps at 30s", () => {
  assert.equal(backoffMs(0), 1000);
  assert.equal(backoffMs(1), 2000);
  assert.equal(backoffMs(2), 4000);
  assert.equal(backoffMs(10), 30000);
});

test("rate-limit and already-exists errors are recognised from agent messages", () => {
  assert.equal(isRateLimitError(new Error("/api/v1/attachments/upload failed (429): {}")), true);
  assert.equal(isRateLimitError(new Error("insert failed (500)")), false);
  assert.equal(isAlreadyExistsError(new Error("/api/v1/attachments/upload failed (503): {\"error\":\"already exists\"}")), true);
  assert.equal(isAlreadyExistsError(new Error("object already exists")), true);
  assert.equal(isAlreadyExistsError(new Error("insert failed (500)")), false);
});

test("withRateLimitRetry retries 429s, then succeeds; other errors are final", async () => {
  const waits: number[] = [];
  let calls = 0;
  const out = await withRateLimitRetry(async () => {
    calls++;
    if (calls < 3) throw new Error("failed (429)");
    return "ok";
  }, { retries: 4, sleep: async (ms: number) => { waits.push(ms); } });
  assert.equal(out, "ok");
  assert.equal(calls, 3);
  assert.deepEqual(waits, [1000, 2000]);

  let calls2 = 0;
  await assert.rejects(withRateLimitRetry(async () => { calls2++; throw new Error("failed (500)"); },
    { retries: 4, sleep: async () => {} }), /500/);
  assert.equal(calls2, 1);

  let calls3 = 0;
  await assert.rejects(withRateLimitRetry(async () => { calls3++; throw new Error("failed (429)"); },
    { retries: 2, sleep: async () => {} }), /429/);
  assert.equal(calls3, 3);
});
