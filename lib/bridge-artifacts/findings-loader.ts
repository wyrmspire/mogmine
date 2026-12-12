import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ARTIFACT_DIR = dirname(fileURLToPath(import.meta.url));
const MANIFEST_PATH = resolve(ARTIFACT_DIR, "manifest.json");

export const DEFAULT_FINDINGS_LIMIT = 20;
export const MAX_FINDINGS_LIMIT = 50;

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
}

export interface FindingsQueryResult {
  schemaVersion: string;
  sourceCommit: string;
  totalMatched: number;
  returned: number;
  entries: BridgeFindingEntry[];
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
    : manifest.artifacts.find((a) => a.kind === "findings-export-v1");
  if (!entry) {
    throw new Error(`Bridge findings artifact not found: ${id ?? "default"}`);
  }
  const filePath = resolve(ARTIFACT_DIR, entry.localPath);
  const rawBytes = verifyArtifactSha256(filePath, entry.sha256, entry.id);
  return JSON.parse(rawBytes.toString("utf8")) as FindingsExportArtifact;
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
  ];
  return fields.some((f) => typeof f === "string" && f.toLowerCase().includes(needle));
}

export function queryBridgeFindings(options: FindingsQueryOptions = {}): FindingsQueryResult {
  const artifact = loadBridgeFindings(options.artifactId);
  const topicNeedle = options.topic?.trim().toLowerCase();
  const statusNeedle = options.status?.trim().toLowerCase();

  const filtered = artifact.entries.filter((entry) => {
    if (statusNeedle && entry.status.toLowerCase() !== statusNeedle) {
      return false;
    }
    if (topicNeedle && !matchesTopic(entry, topicNeedle)) {
      return false;
    }
    return true;
  });

  const rawLimit = options.limit ?? DEFAULT_FINDINGS_LIMIT;
  const cap = Math.max(1, Math.min(MAX_FINDINGS_LIMIT, Math.floor(rawLimit)));
  const sliced = filtered.slice(0, cap);

  return {
    schemaVersion: artifact.schema_version,
    sourceCommit: artifact.source_commit,
    totalMatched: filtered.length,
    returned: sliced.length,
    entries: sliced,
  };
}
