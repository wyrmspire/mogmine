import assert from "node:assert/strict";
import { test } from "node:test";
import {
  appendErrorMessage, appendRevisionArgs, buildAnswerPayload,
  lastResponseRevision, parseAppendReceipt,
} from "../scenario/answer-submit.ts";
import { canonicalJson, canonicalSha256Hex } from "../scenario/canonical.ts";
import { canonicalSha256 } from "../scenario/persistence.ts";

test("payload matches the CLI/API shape exactly, so hashes agree", async () => {
  const built = buildAnswerPayload({
    action: "long", note: "hill on the left",
    geometry: { entry: 100, stop: 95, target: 110, tick: 0.25 },
  });
  assert.deepEqual(built, {
    ok: true,
    payload: {
      action: "long", note: "hill on the left",
      geometry: { entry: 100, stop: 95, target: 110, tick: 0.25 },
    },
  });
  if (!built.ok) return;
  // Browser WebCrypto pin == server node:crypto pin over the same payload.
  assert.equal(await canonicalSha256Hex(built.payload), canonicalSha256(built.payload));
  assert.equal(canonicalJson({ b: 1, a: [99.0, "x"] }), '{"a":[99,"x"],"b":1}');
});

test("wait/no-trade/discuss carry no geometry; blank note drops out", () => {
  assert.deepEqual(buildAnswerPayload({ action: "wait", note: "  " }),
    { ok: true, payload: { action: "wait" } });
  assert.deepEqual(buildAnswerPayload({ action: "discuss", note: "why here?" }),
    { ok: true, payload: { action: "discuss", note: "why here?" } });
  const bad = buildAnswerPayload({
    action: "no-trade", geometry: { entry: 100, stop: 95, target: 110, tick: 0.25 },
  });
  assert.equal(bad.ok, false);
});

test("crossing or off-tick geometry is refused, never clamped", () => {
  const crossing = buildAnswerPayload({
    action: "long", geometry: { entry: 100, stop: 101, target: 110, tick: 0.25 },
  });
  assert.equal(crossing.ok, false);
  if (!crossing.ok) assert.match(crossing.error, /stop has to be below/);
  const offTick = buildAnswerPayload({
    action: "short", geometry: { entry: 100.1, stop: 105, target: 90, tick: 0.25 },
  });
  assert.equal(offTick.ok, false);
  if (!offTick.ok) assert.match(offTick.error, /off the 0\.25 tick grid/);
});

test("a correction names the answer it corrects", () => {
  assert.deepEqual(
    buildAnswerPayload({ action: "wait", correctsRevision: 1 }),
    { ok: true, payload: { action: "wait", corrects_revision: 1 } });
  assert.equal(buildAnswerPayload({ action: "wait", correctsRevision: 0 }).ok, false);
  assert.equal(lastResponseRevision([
    { revision: 1, kind: "response" }, { revision: 2, kind: "note" },
    { revision: 3, kind: "response" },
  ]), 3);
  assert.equal(lastResponseRevision([]), null);
  assert.equal(lastResponseRevision([{ revision: "1", kind: "response" }]), undefined);
  assert.equal(lastResponseRevision(null), undefined);
});

test("RPC args, receipt parsing and error words fail closed", () => {
  const sha = "a".repeat(64);
  assert.deepEqual(appendRevisionArgs("scn-1", 0, "route-1", { action: "wait" }, sha), {
    p_scenario_id: "scn-1", p_expected_revision: 0, p_request_id: "route-1",
    p_kind: "response", p_payload: { action: "wait" }, p_payload_sha256: sha,
  });
  assert.deepEqual(parseAppendReceipt([{ revision: 1, payload_sha256: sha, replayed: false }]),
    { revision: 1, payloadSha256: sha, replayed: false });
  assert.equal(parseAppendReceipt([{ revision: 1, payload_sha256: "nope", replayed: false }]), null);
  assert.equal(parseAppendReceipt([]), null);
  assert.match(appendErrorMessage({ code: "40001" }), /changed since you opened it/);
  assert.match(appendErrorMessage({ code: "PGRST202" }), /storage isn't live yet/);
  assert.match(appendErrorMessage({ code: "42501" }), /isn't yours/);
});
