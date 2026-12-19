import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  getDrawnEntries,
  getNotDrawnEntries,
  loadAtlasMap,
} from "../bridge-artifacts/atlas-map-loader.ts";
import { loadBridgeLevelsetManifest } from "../bridge-artifacts/levelset-loader.ts";
import { buildAtlasPremarketPlan } from "../daily-flow/atlas-premarket.ts";

const ID = "atlas-2026-06-16-morning_0630";
const HERE = dirname(fileURLToPath(import.meta.url));
const PRODUCER_COPY = resolve(
  HERE,
  "../bridge-artifacts/maps/atlas-2026-06-16-morning_0630.json",
);

test("manifest pins the frozen Bridge atlas map with its producer provenance", () => {
  const manifest = loadBridgeLevelsetManifest();
  const entry = manifest.artifacts.find((a) => a.id === ID);
  assert.ok(entry);
  assert.equal(entry.kind, "atlas-map-1");
  assert.equal(entry.sourceRepo, "mogbridge");
  assert.equal(entry.sourceCommit, "07ee193");
  assert.equal(
    entry.sourcePath,
    "pine-parity/atlas-v1/maps/atlas-2026-06-16-morning_0630.json",
  );
  assert.equal(entry.sessionDate, "2026-06-16");
});

test("transported artifact is byte-identical in content to the producer map", () => {
  const map = loadAtlasMap(ID); // throws unless manifest sha256 matches
  const raw = JSON.parse(readFileSync(PRODUCER_COPY, "utf8"));
  assert.equal(map.session, raw.session);
  assert.equal(map.gate, raw.gate);
  assert.equal(map.reference_price, raw.reference_price);
  assert.equal(map.constituents.length, raw.constituents.length);
  // Constituent equality, field by field on the identity-bearing fields.
  for (let i = 0; i < raw.constituents.length; i++) {
    const a = map.constituents[i];
    const b = raw.constituents[i];
    assert.equal(a.scope, b.scope);
    assert.equal(a.family, b.family);
    assert.equal(a.lo, b.lo);
    assert.equal(a.hi, b.hi);
    assert.equal(a.known_at, b.known_at);
    assert.equal(a.drawn, b.drawn);
  }
});

test("consumer counts match the producer header and every drawn entry is known by the gate", () => {
  const map = loadAtlasMap(ID);
  assert.equal(map.n_constituents, 70);
  assert.equal(map.n_drawn, 41);
  assert.equal(map.n_withheld, 6);
  const drawn = getDrawnEntries(map);
  assert.equal(drawn.length, 41);
  const gateMs = Date.parse(map.gate);
  for (const e of drawn) {
    assert.ok(Date.parse(e.knownAt) <= gateMs, `${e.scope} known_at after gate`);
  }
  const notDrawn = getNotDrawnEntries(map);
  assert.equal(notDrawn.length, 70 - 41);
  assert.ok(notDrawn.every((w) => w.cutReason.length > 0));
  // The producer header's n_withheld counts only cut_reason "withheld".
  assert.equal(notDrawn.filter((w) => w.cutReason === "withheld").length, map.n_withheld);
});

test("premarket plan: reference sits in the volume shelf, obstacles and ADR room are the producer's", () => {
  const plan = buildAtlasPremarketPlan(ID);
  assert.equal(plan.session, "2026-06-16");
  assert.equal(plan.referencePrice, 7631.75);
  assert.equal(plan.allKnownByGate, true);
  assert.equal(plan.cantTell, null);
  // 7631.75 is inside the drawn SHELF-volume zone 7625-7632.
  assert.ok(
    plan.containingZones.some(
      (z) => z.scope === "SHELF-volume" && z.low === 7625 && z.high === 7632,
    ),
  );
  // Nearest drawn edge above/below, recomputed independently here.
  const map = loadAtlasMap(ID);
  const drawn = getDrawnEntries(map);
  const expectAbove = Math.min(...drawn.filter((e) => e.low > 7631.75).map((e) => e.low));
  const expectBelow = Math.max(...drawn.filter((e) => e.high < 7631.75).map((e) => e.high));
  assert.equal(plan.firstObstacleAbove?.low, expectAbove);
  assert.equal(plan.firstObstacleBelow?.high, expectBelow);
  assert.ok(plan.adrRoomAbove !== null && plan.adrRoomAbove > 0);
  assert.ok(plan.adrRoomBelow !== null && plan.adrRoomBelow > 0);
  assert.equal(plan.withheldCount, 6);
  assert.equal(plan.notDrawn.length, 29);
});

test("settlement stays a formula entry, distinct from prior RTH close", () => {
  const drawn = getDrawnEntries(loadAtlasMap(ID));
  const settle = drawn.find((e) => e.scope === "SETTLE-formula");
  const pdc = drawn.find((e) => e.scope === "PDC-R");
  assert.ok(settle);
  assert.ok(pdc);
  assert.equal(settle.truth, "formula");
  assert.match(settle.source, /never official/);
  assert.notEqual(settle.low, pdc.low);
});

test("loader refuses an unknown artifact id", () => {
  assert.throws(() => loadAtlasMap("atlas-1999-01-01-nope"), /not found/);
});
