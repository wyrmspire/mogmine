import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ARTIFACT_DIR = dirname(fileURLToPath(import.meta.url));
const MANIFEST_PATH = resolve(ARTIFACT_DIR, "manifest.json");

export interface BridgeArtifactManifestEntry {
  id: string;
  kind: string;
  sessionDate: string;
  symbol: string;
  sourceRepo: string;
  sourceCommit: string;
  sourcePath: string;
  localPath: string;
  sha256: string;
}

export interface BridgeArtifactManifest {
  schemaVersion: string;
  artifacts: BridgeArtifactManifestEntry[];
}

export interface BridgeLevelEntry {
  key: string;
  label: string;
  price: number;
  source: string;
}

export interface BridgeDrawing {
  type: "line" | "zone";
  price?: number;
  low?: number;
  high?: number;
  label: string;
  role: string;
  colour: string;
  constituents: string[];
  render_from?: string;
  render_to?: string;
}

export interface BridgeAdrBand {
  center: number;
  low: number;
  high: number;
}

export interface BridgeLevelsetArtifact {
  session_date: string;
  cutoff_as_of: string;
  adr: {
    value: number;
    anchor_globex_open: number;
    proximity?: {
      schema_version: string;
      adr: number;
      day_open: number;
      half_width: number;
      adr_high: number;
      adr_low: number;
      near_adr_high: BridgeAdrBand;
      near_adr_low: BridgeAdrBand;
      known_at: string;
    };
    executable?: {
      adr_high: number;
      adr_low: number;
      adr7_high: number;
      adr7_low: number;
    };
  };
  levels_used: BridgeLevelEntry[];
  drawings: BridgeDrawing[];
  provenance: {
    schema_version: string;
    code_sha: string;
    inputs_hash: string;
    params_hash: string;
  };
}

export interface CanonicalBridgeLevel extends BridgeLevelEntry {
  availableAt: number;
}

export interface CanonicalAdrZone {
  label: string;
  low: number;
  high: number;
  role: string;
  renderFrom: number | null;
  renderTo: number | null;
}

export function loadBridgeLevelsetManifest(): BridgeArtifactManifest {
  const raw = readFileSync(MANIFEST_PATH, "utf8");
  return JSON.parse(raw) as BridgeArtifactManifest;
}

export function loadBridgeLevelset(id?: string): BridgeLevelsetArtifact {
  const manifest = loadBridgeLevelsetManifest();
  const entry = id
    ? manifest.artifacts.find((a) => a.id === id)
    : manifest.artifacts.find((a) => a.kind === "levelset-5");
  if (!entry) {
    throw new Error(`Bridge levelset artifact not found: ${id ?? "default"}`);
  }
  const filePath = resolve(ARTIFACT_DIR, entry.localPath);
  const rawBytes = readFileSync(filePath);
  const actualSha = createHash("sha256").update(rawBytes).digest("hex");
  if (actualSha !== entry.sha256) {
    throw new Error(
      `SHA-256 mismatch for Bridge artifact ${entry.id}: expected ${entry.sha256}, got ${actualSha}`,
    );
  }
  return JSON.parse(rawBytes.toString("utf8")) as BridgeLevelsetArtifact;
}

export function getCanonicalLevels(artifact: BridgeLevelsetArtifact): CanonicalBridgeLevel[] {
  const availableAt = Date.parse(artifact.cutoff_as_of);
  return artifact.levels_used.map((lvl) => ({
    ...lvl,
    availableAt,
  }));
}

export function getAdrZones(artifact: BridgeLevelsetArtifact): CanonicalAdrZone[] {
  return artifact.drawings
    .filter((d) => d.type === "zone" && d.role === "adr" && d.low !== undefined && d.high !== undefined)
    .map((d) => ({
      label: d.label,
      low: d.low!,
      high: d.high!,
      role: d.role,
      renderFrom: d.render_from ? Date.parse(d.render_from) : null,
      renderTo: d.render_to ? Date.parse(d.render_to) : null,
    }));
}
