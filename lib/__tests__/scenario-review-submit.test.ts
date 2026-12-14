import assert from "node:assert/strict";
import { test } from "node:test";
import {
  appendReviewArgs, buildReviewPayload, headRevision, lastReviewRevision,
} from "../scenario/review-submit.ts";
import { canonicalSha256Hex } from "../scenario/canonical.ts";
import { canonicalSha256 } from "../scenario/persistence.ts";

const SHA = "b".repeat(64);

test("payload pins the gate answer and the shown seal", async () => {
  const built = buildReviewPayload({
    note: "the hill held; my stop was inside the noise",
    verdict: "take-again", responseRevision: 2, revealSha256: SHA,
  });
  assert.deepEqual(built, {
    ok: true,
    payload: {
      response_revision: 2, reveal_sha256: SHA,
      note: "the hill held; my stop was inside the noise", verdict: "take-again",
    },
  });
  if (!built.ok) return;
  // Browser WebCrypto pin == server node:crypto pin over the same payload.
  assert.equal(await canonicalSha256Hex(built.payload), canonicalSha256(built.payload));
});

test("an empty review teaches nothing and is refused", () => {
  assert.equal(buildReviewPayload({ responseRevision: 1, revealSha256: SHA }).ok, false);
  assert.equal(buildReviewPayload({
    note: "   ", responseRevision: 1, revealSha256: SHA,
  }).ok, false);
  // Words alone, or a verdict alone (can't-tell is a real answer), both save.
  assert.equal(buildReviewPayload({
    note: "wait was right", responseRevision: 1, revealSha256: SHA,
  }).ok, true);
  assert.deepEqual(buildReviewPayload({
    verdict: "cant-tell", responseRevision: 1, revealSha256: SHA,
  }), { ok: true, payload: { response_revision: 1, reveal_sha256: SHA, verdict: "cant-tell" } });
});

test("bad pins, verdicts and correction links fail closed", () => {
  assert.equal(buildReviewPayload({
    note: "x", responseRevision: 0, revealSha256: SHA,
  }).ok, false);
  assert.equal(buildReviewPayload({
    note: "x", responseRevision: 1, revealSha256: "nope",
  }).ok, false);
  assert.equal(buildReviewPayload({
    note: "x", verdict: "maybe" as never, responseRevision: 1, revealSha256: SHA,
  }).ok, false);
  assert.deepEqual(buildReviewPayload({
    note: "second look", responseRevision: 1, revealSha256: SHA, correctsRevision: 3,
  }), {
    ok: true,
    payload: {
      response_revision: 1, reveal_sha256: SHA,
      note: "second look", corrects_revision: 3,
    },
  });
  assert.equal(buildReviewPayload({
    note: "x", responseRevision: 1, revealSha256: SHA, correctsRevision: 0,
  }).ok, false);
});

test("RPC args carry the review kind; revision reads fail closed", () => {
  assert.deepEqual(appendReviewArgs("scn-1", 2, "route-1", { note: "x" }, SHA), {
    p_scenario_id: "scn-1", p_expected_revision: 2, p_request_id: "route-1",
    p_kind: "review", p_payload: { note: "x" }, p_payload_sha256: SHA,
  });
  const rows = [
    { revision: 1, kind: "response" }, { revision: 2, kind: "review" },
    { revision: 3, kind: "response" }, { revision: 4, kind: "review" },
  ];
  assert.equal(lastReviewRevision(rows), 4);
  assert.equal(lastReviewRevision([{ revision: 1, kind: "response" }]), null);
  assert.equal(lastReviewRevision([{ revision: "1", kind: "review" }]), undefined);
  assert.equal(lastReviewRevision(null), undefined);
  assert.equal(headRevision(rows), 4);
  assert.equal(headRevision([]), 0);
  assert.equal(headRevision([{ revision: 0, kind: "response" }]), undefined);
  assert.equal(headRevision("nope"), undefined);
});
