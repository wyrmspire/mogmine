import test from "node:test";
import assert from "node:assert/strict";
import {
  getAdrZones,
  getCanonicalLevels,
  loadBridgeLevelset,
  loadBridgeLevelsetManifest,
} from "../bridge-artifacts/levelset-loader.ts";

test("manifest lists pinned mogbridge levelset-5 artifact", () => {
  const manifest = loadBridgeLevelsetManifest();
  assert.equal(manifest.schemaVersion, "1.0.0");
  assert.ok(manifest.artifacts.length >= 1);
  const entry = manifest.artifacts.find((a) => a.id === "2026-11-24-levelset5-fe89c071931b");
  assert.ok(entry);
  assert.equal(entry.sourceRepo, "mogbridge");
  assert.equal(entry.sourceCommit, "781a2c5");
  assert.equal(entry.kind, "levelset-5");
});

test("loadBridgeLevelset verifies sha256 and exposes canonical levels and ADR zones", () => {
  const artifact = loadBridgeLevelset("2026-11-24-levelset5-fe89c071931b");
  assert.equal(artifact.session_date, "2026-11-24");
  assert.equal(artifact.provenance.schema_version, "mogbridge-levelset-5");

  const levels = getCanonicalLevels(artifact);
  assert.ok(levels.length > 0);
  const pdh = levels.find((l) => l.key === "pdh");
  assert.ok(pdh);
  assert.equal(pdh.price, 7313.5);
  assert.equal(pdh.availableAt, Date.parse("2026-11-24T14:25:00.000Z"));

  const adrZones = getAdrZones(artifact);
  assert.equal(adrZones.length, 2);
  assert.equal(adrZones[0].role, "adr");
  assert.equal(adrZones[0].low, 7374.75);
  assert.equal(adrZones[0].high, 7380.75);
});

test("loadBridgeLevelset throws on unknown artifact id", () => {
  assert.throws(() => loadBridgeLevelset("non-existent-id"), /not found/);
});
