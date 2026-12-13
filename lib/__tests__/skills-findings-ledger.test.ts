import test from "node:test";
import assert from "node:assert/strict";
import { loadBridgeFindings, queryBridgeFindings } from "../bridge-artifacts/findings-loader.ts";
import { runResearchFindings } from "../strategy-lab/skills/findings.ts";
import { executeSkills } from "../strategy-lab/execute.ts";
import { getSkill } from "../strategy-lab/registry.ts";

test("default retrieval uses full authoritative ledger while explicit v1 remains available", () => {
  const artifact = loadBridgeFindings();
  assert.equal(artifact.schema_version, "findings-export-v2");
  const claims = artifact.entries.filter(e => e.provenance.kind === "claim");
  assert.equal(claims.length, 148);
  assert.equal(claims.find(e => e.id === "B-01")?.evidence_grade, "FAILED");
  assert.equal(loadBridgeFindings("findings-export-v1").schema_version, "findings-export-v1");
  assert.throws(() => loadBridgeFindings("2026-11-24-levelset5-fe89c071931b"), /not found/);
});

test("retrieved knowledge retains closure, evidence, promotion and source identity", () => {
  const result = runResearchFindings({ topic: "B-01", limit: 1 });
  assert.equal(result.knowledgeMode, "current");
  assert.match(result.notice, /historical decision/);
  assert.equal(result.sourceCommit, "fb8293f509403b754ffe197e54be7d5821e68c17");
  assert.equal(result.entries[0].promotion_status, "not-established-by-ledger");
  assert.equal(result.entries[0].evidence_grade, "FAILED");
  assert.equal(result.entries[0].published_at, null);
  assert.match(result.entries[0].limitations, /production promotion/);
});

test("unknown publication clocks never become historical decision-time findings", () => {
  const result = queryBridgeFindings({ knowledgeMode: "decision-time", asOf: "2026-11-24T14:25:00Z" });
  assert.equal(result.returned, 0);
  assert.ok(result.withheldForKnowledgeTime >= 148);
  assert.match(result.notice, /unknown clocks are withheld/);
  assert.throws(() => queryBridgeFindings({ knowledgeMode: "decision-time" }), /valid asOf/);
  assert.throws(() => queryBridgeFindings({ knowledgeMode: "decision-time", asOf: "bad" }), /valid asOf/);
  assert.throws(() => queryBridgeFindings({ limit: NaN }), /finite/);
});

test("registered AI skill retrieves rejection evidence beyond the default first page", () => {
  const metadata = getSkill("researchFindings@1")!.meta;
  assert.ok(metadata.params.some(p => p.key === "topic" && p.type === "enum" && p.options?.includes("rejection")));
  // The shared executor requires a closed bar near the decision time, even for a research lookup.
  const bar = { time: Date.parse("2026-12-11T14:59:00Z"), open: 1, high: 2, low: 1, close: 1, volume: 1 };
  const result = executeSkills({ bars: [bar], at: "2026-12-11T15:00:00Z", skillRefs: ["researchFindings@1"],
    params: { "researchFindings@1": { topic: "rejection", limit: 50 } } });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  const output = result.results[0];
  assert.equal(output.status, "ok");
  if (output.status !== "ok") return;
  const entries = JSON.parse(String(output.values?.entriesJson));
  assert.equal(entries.find((entry: { id: string }) => entry.id === "B-01")?.evidence_grade, "FAILED");
  assert.equal(output.values?.knowledgeMode, "current");
});
