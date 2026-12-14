import assert from "node:assert/strict";
import { test } from "node:test";
import { rowsToRecord } from "../scenario/after-page.ts";

const PIN = "b".repeat(64);
const row = (revision: number, kind: string, payload: unknown) => ({
  revision, kind, payload, created_at: "2026-12-13T20:00:00Z",
});

test("call, correction and review fold in order with geometry and pins", () => {
  const record = rowsToRecord([
    row(3, "review", { response_revision: 1, reveal_sha256: PIN, verdict: "take-again", note: "the shelf held" }),
    row(1, "response", {
      action: "long", note: "greener slope into the shelf",
      geometry: { entry: 6800, stop: 6790, target: 6820, tick: 0.25 },
    }),
    row(2, "response", { action: "wait", corrects_revision: 1, note: "too early" }),
  ]);
  assert.ok(record);
  assert.deepEqual(record.entries.map((e) => [e.revision, e.headline]), [
    [1, "Long"], [2, "Correction — wait"], [3, "Review — take it again"],
  ]);
  assert.match(record.entries[0].lines[0], /entry 6800\.00 · stop 6790\.00 · target 6820\.00/);
  assert.match(record.entries[0].lines[1], /risk 10\.00 pts · reward 20\.00 pts · 2\.0R/);
  assert.equal(record.entries[0].note, "greener slope into the shelf");
  assert.match(record.entries[1].lines[0], /corrects revision 1/);
  assert.match(record.entries[2].lines[0], /answer at revision 1/);
  assert.equal(record.latestCall, "wait");
  assert.equal(record.latestVerdict, "take-again");
});

test("bookkeeping revisions stay off the page; empty chain is an empty record", () => {
  const record = rowsToRecord([row(1, "scenario", { imported: true }), row(2, "note", { text: "x" })]);
  assert.deepEqual(record, { entries: [], latestCall: null, latestVerdict: null });
  assert.deepEqual(rowsToRecord([]), { entries: [], latestCall: null, latestVerdict: null });
});

test("a review without a verdict keeps the earlier verdict as latest", () => {
  const record = rowsToRecord([
    row(1, "response", { action: "no-trade" }),
    row(2, "review", { response_revision: 1, reveal_sha256: PIN, verdict: "cant-tell" }),
    row(3, "review", { response_revision: 1, reveal_sha256: PIN, note: "still unsure", corrects_revision: 2 }),
  ]);
  assert.ok(record);
  assert.equal(record.entries[2].headline, "Review");
  assert.equal(record.latestCall, "no-trade");
  assert.equal(record.latestVerdict, "cant-tell");
});

test("attributed research ideas sit beside his words; half-attributed fails closed", () => {
  const record = rowsToRecord([
    row(1, "response", { action: "long", note: "dip into shelf" }),
    row(2, "note", { author: "Tappy", response_revision: 1, reveal_sha256: PIN,
      note: "try the same dip with the weekly VWAP band as the stop" }),
    row(3, "note", { author: "Tappy", response_revision: 1, reveal_sha256: PIN,
      note: "band stop was too tight; structure stop instead", corrects_revision: 2 }),
  ]);
  assert.ok(record);
  assert.deepEqual(record.entries.map((e) => [e.kind, e.headline]), [
    ["response", "Long"],
    ["note", "Research idea — Tappy"],
    ["note", "Research idea — Tappy"],
  ]);
  assert.match(record.entries[1].lines[0], /research idea drawn from the answer at revision 1/);
  assert.match(record.entries[2].lines[1], /corrects the research idea at revision 2/);
  assert.equal(record.latestCall, "long", "a research idea never moves his call");
  // Author claimed but pins/note missing: refuse the whole record.
  assert.equal(rowsToRecord([row(1, "note", { author: "Tappy", note: "x" })]), null);
  assert.equal(rowsToRecord([row(1, "note",
    { author: "Tappy", response_revision: 1, reveal_sha256: PIN })]), null);
});

test("malformed rows or payloads fail closed instead of guessing", () => {
  assert.equal(rowsToRecord(null), null);
  assert.equal(rowsToRecord([{ revision: 1, kind: "response" }]), null);
  assert.equal(rowsToRecord([row(1, "response", { action: "yolo" })]), null);
  assert.equal(rowsToRecord([row(1, "response", { action: "long", geometry: { entry: 1, stop: "x", target: 2 } })]), null);
  assert.equal(rowsToRecord([row(1, "review", { response_revision: 1, reveal_sha256: "nope" })]), null);
  assert.equal(rowsToRecord([row(1, "review", { response_revision: 1, reveal_sha256: PIN, verdict: "great" })]), null);
  assert.equal(rowsToRecord([row(1, "mystery", {})]), null);
});
