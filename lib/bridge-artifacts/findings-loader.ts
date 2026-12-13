import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve, relative, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";

const ARTIFACT_DIR = dirname(fileURLToPath(import.meta.url));
const MANIFEST_PATH = resolve(ARTIFACT_DIR, "manifest.json");

import { DEFAULT_FINDINGS_LIMIT, MAX_FINDINGS_LIMIT } from "./findings-constants.ts";
export { DEFAULT_FINDINGS_LIMIT, MAX_FINDINGS_LIMIT } from "./findings-constants.ts";

export interface FindingsManifestEntry {
  id: string;
  kind: string;
  sourceRepo: string;
  sourceCommit: string;
  sourcePath: string;
  localPath: string;
  sha256: string;
}

export interface FindingsManifest {
  schemaVersion: string;
  artifacts: FindingsManifestEntry[];
}

export interface BridgeFindingProvenance {
  source_file: string;
  line: number;
  kind: string;
  date?: string;
  target?: string;
  gate_verdict?: string;
  trials?: string;
  code_sha?: string;
  note?: string;
  [key: string]: unknown;
}

export interface BridgeFindingEntry {
  id: string;
  title: string;
  citation: string;
  provenance: BridgeFindingProvenance;
  evidence_grade: string;
  status: string;
  limitations: string;
  published_at?: string | null;
  promotion_status?: string;
  supersession?: string | null;
  use?: string;
  closed_line?: string;
}

export interface FindingsExportArtifact {
  schema_version: string;
  source_commit: string;
  entries: BridgeFindingEntry[];
}

export interface FindingsQueryOptions {
  topic?: string;
  status?: string;
  limit?: number;
  artifactId?: string;
  knowledgeMode?: "current" | "decision-time";
  asOf?: string;
}

export interface FindingsQueryResult {
  schemaVersion: string;
  sourceCommit: string;
  totalMatched: number;
  returned: number;
  entries: BridgeFindingEntry[];
  knowledgeMode: "current" | "decision-time";
  withheldForKnowledgeTime: number;
  notice: string;
}

export function verifyArtifactSha256(filePath: string, expectedSha256: string, id: string): Buffer {
  const rawBytes = readFileSync(filePath);
  const actualSha = createHash("sha256").update(rawBytes).digest("hex");
  if (actualSha !== expectedSha256) {
    throw new Error(
      `SHA-256 mismatch for Bridge artifact ${id}: expected ${expectedSha256}, got ${actualSha}`,
    );
  }
  return rawBytes;
}

export function loadBridgeFindings(id?: string): FindingsExportArtifact {
  const manifest = JSON.parse(readFileSync(MANIFEST_PATH, "utf8")) as FindingsManifest;
  const entry = id
    ? manifest.artifacts.find((a) => a.id === id)
    : manifest.artifacts.find((a) => a.kind === "findings-export-v2") ?? manifest.artifacts.find((a) => a.kind === "findings-export-v1");
  if (!entry || !["findings-export-v1", "findings-export-v2"].includes(entry.kind)) {
    throw new Error(`Bridge findings artifact not found: ${id ?? "default"}`);
  }
  const filePath = resolve(ARTIFACT_DIR, entry.localPath);
  const rel = relative(ARTIFACT_DIR, filePath);
  if (rel.startsWith("..") || isAbsolute(rel)) throw new Error("Findings artifact path escapes artifact root");
  const rawBytes = verifyArtifactSha256(filePath, entry.sha256, entry.id);
  const artifact = JSON.parse(rawBytes.toString("utf8")) as FindingsExportArtifact;
  if (artifact.schema_version !== entry.kind || (entry.kind === "findings-export-v2" && artifact.source_commit !== entry.sourceCommit) || !Array.isArray(artifact.entries)) {
    throw new Error("Findings artifact schema/source identity mismatch");
  }
  if (artifact.entries.some(e => !e.id || !e.citation || !e.provenance?.source_file || typeof e.title !== "string" || typeof e.status !== "string" || typeof e.evidence_grade !== "string")) {
    throw new Error("Malformed findings entry");
  }
  return artifact;
}

function matchesTopic(entry: BridgeFindingEntry, needle: string): boolean {
  const fields = [
    entry.id,
    entry.title,
    entry.citation,
    entry.limitations,
    entry.provenance?.kind,
    entry.provenance?.target,
    entry.provenance?.note,
    entry.provenance?.source_file,
    entry.provenance?.evidence,
    entry.evidence_grade,
    entry.use,
    entry.supersession,
  ];
  return fields.some((f) => typeof f === "string" && f.toLowerCase().includes(needle));
}

export function queryBridgeFindings(options: FindingsQueryOptions = {}): FindingsQueryResult {
  const artifact = loadBridgeFindings(options.artifactId);
  const topicNeedle = options.topic?.trim().toLowerCase();
  const statusNeedle = options.status?.trim().toLowerCase();
  const knowledgeMode = options.knowledgeMode ?? "current";
  if (!["current", "decision-time"].includes(knowledgeMode)) throw new Error("Invalid findings knowledge mode");
  const cutoff = options.asOf === undefined ? NaN : Date.parse(options.asOf);
  if (knowledgeMode === "decision-time" && !Number.isFinite(cutoff)) throw new Error("Decision-time findings require a valid asOf timestamp");
  let withheldForKnowledgeTime = 0;

  const filtered = artifact.entries.filter((entry) => {
    if (statusNeedle && entry.status.toLowerCase() !== statusNeedle) {
      return false;
    }
    if (topicNeedle && !matchesTopic(entry, topicNeedle)) {
      return false;
    }
    if (knowledgeMode === "decision-time") {
      const published = entry.published_at ? Date.parse(entry.published_at) : NaN;
      if (!Number.isFinite(published) || published > cutoff) { withheldForKnowledgeTime++; return false; }
    }
    return true;
  });

  const rawLimit = options.limit ?? DEFAULT_FINDINGS_LIMIT;
  if (!Number.isFinite(rawLimit)) throw new Error("Findings limit must be finite");
  const cap = Math.max(1, Math.min(MAX_FINDINGS_LIMIT, Math.floor(rawLimit)));
  // A claim-ID lookup must not be displaced by a substring such as MB-01.
  const ranked = topicNeedle
    ? [...filtered].sort((a, b) => Number(b.id.toLowerCase() === topicNeedle) - Number(a.id.toLowerCase() === topicNeedle))
    : filtered;
  const sliced = ranked.slice(0, cap);

  return {
    schemaVersion: artifact.schema_version,
    sourceCommit: artifact.source_commit,
    totalMatched: filtered.length,
    returned: sliced.length,
    entries: sliced,
    knowledgeMode, withheldForKnowledgeTime,
    notice: knowledgeMode === "current" ? "Current-knowledge snapshot; do not imply these findings were available at a historical decision. Evidence grade is not production promotion or a validated trading edge." : "Only findings with verified publication time at or before asOf are included; unknown clocks are withheld.",
  };
}
