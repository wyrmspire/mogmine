import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  BridgeLevelsetSelectionError, createBridgeLevelsetReader, loadBridgeLevelset,
  loadBridgeLevelsetForRequest, type BridgeArtifactManifestEntry, type BridgeLevelsetArtifact,
  type BridgeLevelsetRequest,
} from "../bridge-artifacts/levelset-loader.ts";
import { buildPremarketContextBundle } from "../daily-flow/premarket-context.ts";

const request: BridgeLevelsetRequest = { sessionDate: "2026-11-24", symbol: "MES", asOf: "2026-11-24T14:25:00Z" };
function fixture(run: (root: string, data: BridgeLevelsetArtifact, entries: BridgeArtifactManifestEntry[], save: () => void) => void) {
  const root = mkdtempSync(join(tmpdir(), "bridge-selection-"));
  const data = structuredClone(loadBridgeLevelset());
  const entries: BridgeArtifactManifestEntry[] = [{ id: "sample", kind: "levelset-5", symbol: "MES", sessionDate: request.sessionDate,
    sourceRepo: "mogbridge", sourceCommit: "test", sourcePath: "specimen.json", localPath: "specimen.json", sha256: "" }];
  const save = () => {
    const bytes = Buffer.from(JSON.stringify(data));
    writeFileSync(join(root, "specimen.json"), bytes);
    entries[0].sha256 = createHash("sha256").update(bytes).digest("hex");
    writeFileSync(join(root, "manifest.json"), JSON.stringify({ schemaVersion: "1.0.0", artifacts: entries }));
  };
  try { save(); run(root, data, entries, save); } finally { rmSync(root, { recursive: true, force: true }); }
}
const code = (expected: string) => (error: unknown) => error instanceof BridgeLevelsetSelectionError && error.code === expected;

test("operational selection matches exact session/instrument/cutoff and never defaults", () => {
  assert.equal(loadBridgeLevelsetForRequest(request).session_date, request.sessionDate);
  assert.throws(() => loadBridgeLevelsetForRequest({ ...request, sessionDate: "2026-11-25" }), code("unavailable"));
  assert.throws(() => loadBridgeLevelsetForRequest({ ...request, symbol: "ES" }), code("unavailable"));
  assert.throws(() => loadBridgeLevelsetForRequest({ ...request, artifactId: "findings-export-v1" }), code("unavailable"));
  assert.throws(() => loadBridgeLevelsetForRequest({ ...request, asOf: "2026-11-24T14:24:59Z" }), code("not-known-yet"));
});
test("invalid days, clocks, missing zones and nonfinite times are rejected", () => {
  for (const asOf of ["bad", "2026-11-24", "2026-11-24T14:25:00", "2026-02-30T14:25:00Z", "2026-11-24T24:00:00Z"]) {
    assert.throws(() => loadBridgeLevelsetForRequest({ ...request, asOf }), code("invalid-request"));
  }
  assert.throws(() => loadBridgeLevelsetForRequest({ ...request, sessionDate: "2026-02-30" }), code("invalid-request"));
});
test("tampered bytes and paths outside trusted artifact root are refused", () => fixture((root, _data, entries, save) => {
  const load = createBridgeLevelsetReader(root);
  writeFileSync(join(root, "specimen.json"), "{}");
  assert.throws(() => load(request), code("integrity"));
  entries[0].localPath = "../specimen.json"; save();
  assert.throws(() => load(request), code("integrity"));
  entries[0].localPath = join(root, "specimen.json"); save();
  assert.throws(() => load(request), code("integrity"));
}));
test("schema, payload session/instrument and cutoff cannot disagree with manifest", () => {
  for (const mutate of [
    (d: BridgeLevelsetArtifact) => { d.session_date = "2026-11-25"; },
    (d: BridgeLevelsetArtifact) => { d.provenance.params = { symbol: "ES" }; },
    (d: BridgeLevelsetArtifact) => { d.provenance.schema_version = "mogbridge-levelset-6"; },
    (d: BridgeLevelsetArtifact) => { d.cutoff_as_of = "bad"; },
    (d: BridgeLevelsetArtifact) => { d.levels_used[0].price = Infinity; },
  ]) fixture((root, data, _entries, save) => {
    mutate(data); save();
    assert.throws(() => createBridgeLevelsetReader(root)(request), code("integrity"));
  });
});
test("ambiguous versions refuse automatic selection and explicit ID selects one", () => fixture((root, _data, entries, save) => {
  entries.push({ ...entries[0], id: "second" }); save();
  const load = createBridgeLevelsetReader(root);
  assert.throws(() => load(request), code("ambiguous"));
  assert.equal(load({ ...request, artifactId: "sample" }).session_date, request.sessionDate);
  entries[1].id = "sample"; save();
  assert.throws(() => load({ ...request, artifactId: "sample" }), code("ambiguous"));
}));
test("premarket request never substitutes historical specimen and retains fixture API", () => {
  assert.throws(() => buildPremarketContextBundle({ request: { ...request, sessionDate: "2026-11-25" } }), code("unavailable"));
  const bundle = buildPremarketContextBundle({ request });
  assert.equal(bundle.sessionDate, request.sessionDate);
  assert.ok(Date.parse(bundle.cutoffAsOf) <= Date.parse(request.asOf));
  assert.equal(bundle.findings.knowledgeMode, "decision-time");
  assert.equal(typeof bundle.findings.notice, "string");
  assert.equal(buildPremarketContextBundle().mode, "simulated");
});
