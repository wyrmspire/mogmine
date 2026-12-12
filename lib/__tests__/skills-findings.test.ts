import assert from "node:assert/strict";
import { writeFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  loadBridgeFindings,
  MAX_FINDINGS_LIMIT,
  queryBridgeFindings,
  verifyArtifactSha256,
} from "../bridge-artifacts/findings-loader.ts";
import { getSkill } from "../strategy-lab/registry.ts";
import { runResearchFindings } from "../strategy-lab/skills/findings.ts";

test("loadBridgeFindings verifies sha256 against manifest and loads entries", () => {
  const artifact = loadBridgeFindings("findings-export-v1");
  assert.equal(artifact.schema_version, "findings-export-v1");
  assert.ok(artifact.entries.length > 0);
});

test("verifyArtifactSha256 throws on hash mismatch", () => {
  const tmpFile = join(tmpdir(), `findings-bad-hash-${Date.now()}.json`);
  writeFileSync(tmpFile, JSON.stringify({ ok: false }), "utf8");
  try {
    assert.throws(
      () => verifyArtifactSha256(tmpFile, "0".repeat(64), "findings-export-v1"),
      /SHA-256 mismatch/,
    );
  } finally {
    unlinkSync(tmpFile);
  }
});

test("queryBridgeFindings filters by topic and status and caps result size", () => {
  const closed = queryBridgeFindings({ status: "CLOSED", limit: 5 });
  assert.ok(closed.totalMatched > 0);
  assert.ok(closed.returned <= 5);
  assert.ok(closed.entries.every((e) => e.status === "CLOSED"));

  const topicFiltered = queryBridgeFindings({ topic: "EXP-001", limit: 3 });
  assert.ok(topicFiltered.totalMatched >= topicFiltered.returned);
  assert.ok(topicFiltered.returned <= 3);
  assert.ok(topicFiltered.returned > 0);

  const capped = queryBridgeFindings({ limit: 999 });
  assert.ok(capped.returned <= MAX_FINDINGS_LIMIT);
});

test("researchFindings@1 is registered and returns citation, provenance, and limitations", () => {
  const skill = getSkill("researchFindings@1");
  assert.ok(skill, "researchFindings@1 should be registered");
  assert.equal(skill.meta.id, "researchFindings");
  assert.equal(skill.meta.version, "1.0.0");

  const res = runResearchFindings({ topic: "EXP-001", limit: 2 });
  assert.ok(res.totalMatched >= res.returned);
  assert.ok(res.returned > 0 && res.returned <= 2);
  const first = res.entries[0]!;
  assert.ok(first.id);
  assert.ok(first.title);
  assert.ok(first.citation);
  assert.ok(first.provenance && typeof first.provenance.source_file === "string");
  assert.ok(typeof first.evidence_grade === "string");
  assert.ok(typeof first.status === "string");
  assert.ok(typeof first.limitations === "string");
});
