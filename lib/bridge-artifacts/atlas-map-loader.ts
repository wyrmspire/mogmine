import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadBridgeLevelsetManifest } from "./levelset-loader.ts";

const ARTIFACT_DIR = dirname(fileURLToPath(import.meta.url));

export interface AtlasConstituent {
  born: string;
  contract: string;
  cut_reason: string | null;
  drawn: boolean;
  family: string;
  hi: number | null;
  kind: "level" | "zone";
  known_at: string;
  lo: number | null;
  pine_computable: boolean;
  render_kind: string;
  scope: string;
  source: string;
  truth: string;
  withheld_reason?: string | null;
}

export interface AtlasMapArtifact {
  schema: string;
  atlas_version: string;
  session: string;
  window: string;
  gate: string;
  symbol: string;
  contract: string;
  map: string;
  reference_kind: string;
  reference_label: string;
  reference_price: number;
  adr_pts: number;
  atr15: number;
  stop_pts: number;
  merge_pts: number;
  n_constituents: number;
  n_drawn: number;
  n_withheld: number;
  bar_source: string;
  roll_rule: string;
  constituents: AtlasConstituent[];
}

/**
 * Loads a pinned MogBridge atlas map (schema mogbridge-atlas-zones-1)
 * from the bridge-artifacts store, verifying the manifest sha256
 * before parsing — the same transport discipline as the levelset-5
 * loader. Throws on unknown id or hash mismatch.
 */
export function loadAtlasMap(id: string): AtlasMapArtifact {
  const manifest = loadBridgeLevelsetManifest();
  const entry = manifest.artifacts.find((a) => a.id === id);
  if (!entry) {
    throw new Error(`Bridge atlas map artifact not found: ${id}`);
  }
  if (entry.kind !== "atlas-map-1") {
    throw new Error(`Bridge artifact ${id} is kind ${entry.kind}, not atlas-map-1`);
  }
  const filePath = resolve(ARTIFACT_DIR, entry.localPath);
  const rawBytes = readFileSync(filePath);
  const actualSha = createHash("sha256").update(rawBytes).digest("hex");
  if (actualSha !== entry.sha256) {
    throw new Error(
      `SHA-256 mismatch for Bridge artifact ${entry.id}: expected ${entry.sha256}, got ${actualSha}`,
    );
  }
  const parsed = JSON.parse(rawBytes.toString("utf8")) as AtlasMapArtifact;
  if (parsed.schema !== "mogbridge-atlas-zones-1") {
    throw new Error(`Atlas map ${id} has unexpected schema: ${parsed.schema}`);
  }
  return parsed;
}

export interface CanonicalAtlasEntry {
  scope: string;
  family: string;
  kind: "level" | "zone";
  low: number;
  high: number;
  knownAt: string;
  source: string;
  truth: string;
}

/** Drawn constituents only, as canonical entries with known-at preserved. */
export function getDrawnEntries(map: AtlasMapArtifact): CanonicalAtlasEntry[] {
  return map.constituents
    .filter((c) => c.drawn && c.lo !== null && c.hi !== null)
    .map((c) => ({
      scope: c.scope,
      family: c.family,
      kind: c.kind,
      low: c.lo as number,
      high: c.hi as number,
      knownAt: c.known_at,
      source: c.source,
      truth: c.truth,
    }));
}

export interface NotDrawnConstituent {
  scope: string;
  family: string;
  /** The producer's cut_reason: withheld, superseded_pool, caps, research_only, ... */
  cutReason: string;
  /** The producer's withheld_reason when it gave one, else null. */
  withheldReason: string | null;
}

/**
 * Constituents the producer did not draw are named, never silently
 * dropped. The producer's own header counts only cut_reason
 * "withheld" as withheld (n_withheld); the rest are cuts
 * (superseded, pool caps, research-only) — kept distinct here.
 */
export function getNotDrawnEntries(map: AtlasMapArtifact): NotDrawnConstituent[] {
  return map.constituents
    .filter((c) => !c.drawn)
    .map((c) => ({
      scope: c.scope,
      family: c.family,
      cutReason: c.cut_reason ?? "not drawn",
      withheldReason: c.withheld_reason ?? null,
    }));
}
