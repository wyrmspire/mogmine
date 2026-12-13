import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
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
    params?: { symbol?: string };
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

/** Historical fixture compatibility only. Operational callers must request a session. */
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

export interface BridgeLevelsetRequest {
  sessionDate: string;
  symbol: string;
  asOf: string;
  artifactId?: string;
}

export type BridgeLevelsetErrorCode = "invalid-request" | "unavailable" | "ambiguous" | "integrity" | "not-known-yet";
export class BridgeLevelsetSelectionError extends Error {
  readonly code: BridgeLevelsetErrorCode;
  constructor(code: BridgeLevelsetErrorCode, message: string) {
    super(message);
    this.code = code;
    this.name = "BridgeLevelsetSelectionError";
  }
}

function refuse(code: BridgeLevelsetErrorCode, message: string): never {
  throw new BridgeLevelsetSelectionError(code, message);
}
function clock(value: unknown): number {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(value)) return NaN;
  const ms = Date.parse(value);
  // Date.parse normalizes impossible calendar dates; never accept that silently.
  const day = value.slice(0, 10);
  const hh = Number(value.slice(11, 13)), mm = Number(value.slice(14, 16)), ss = Number(value.slice(17, 19));
  return validDay(day) && hh < 24 && mm < 60 && ss < 60 && Number.isFinite(ms) ? ms : NaN;
}
function validDay(day: unknown): day is string {
  return typeof day === "string" && /^\d{4}-\d\d-\d\d$/.test(day)
    && Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day;
}

/** Trusted application configuration, useful for isolated artifact validation tests.
 * Neither this directory nor manifest paths are accepted from an API request.
 */
export function createBridgeLevelsetReader(artifactDirectory: string) {
  return (request: BridgeLevelsetRequest): BridgeLevelsetArtifact => {
    if (!request || !validDay(request.sessionDate) || !Number.isFinite(clock(request.asOf))
        || typeof request.symbol !== "string" || !/^[A-Z][A-Z0-9]*$/.test(request.symbol)
        || (request.artifactId !== undefined && (typeof request.artifactId !== "string" || !request.artifactId))) {
      refuse("invalid-request", "A valid sessionDate, exact instrument symbol and timezone-qualified asOf are required.");
    }
    try {
      const root = realpathSync(artifactDirectory);
      const manifest = JSON.parse(readFileSync(resolve(root, "manifest.json"), "utf8")) as BridgeArtifactManifest;
      if (manifest.schemaVersion !== "1.0.0" || !Array.isArray(manifest.artifacts)) refuse("integrity", "Unsupported Bridge manifest.");
      const entries = manifest.artifacts.filter(a => a.kind === "levelset-5"
        && a.sessionDate === request.sessionDate && a.symbol === request.symbol
        && (request.artifactId === undefined || a.id === request.artifactId));
      if (entries.length === 0) refuse("unavailable", "No Bridge levelset matches the requested session and instrument.");
      if (entries.length !== 1) refuse("ambiguous", "Multiple Bridge levelsets match; select a unique artifact version.");
      const entry = entries[0];
      if (!/^[a-f0-9]{64}$/.test(entry.sha256) || typeof entry.localPath !== "string" || isAbsolute(entry.localPath)) {
        refuse("integrity", "Invalid Bridge artifact manifest identity or path.");
      }
      const path = resolve(root, entry.localPath);
      const contained = (candidate: string) => {
        const rel = relative(root, candidate);
        return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
      };
      if (!contained(path) || !contained(realpathSync(path))) refuse("integrity", "Bridge artifact path escapes its trusted directory.");
      const bytes = readFileSync(path);
      if (createHash("sha256").update(bytes).digest("hex") !== entry.sha256) refuse("integrity", "Bridge levelset SHA-256 mismatch.");
      const artifact = JSON.parse(bytes.toString("utf8")) as BridgeLevelsetArtifact;
      if (artifact.provenance?.schema_version !== "mogbridge-levelset-5"
          || !/^[a-f0-9]{64}$/.test(artifact.provenance.inputs_hash)
          || !/^[a-f0-9]{64}$/.test(artifact.provenance.params_hash)
          || artifact.session_date !== entry.sessionDate || artifact.provenance.params?.symbol !== entry.symbol
          || !Number.isFinite(clock(artifact.cutoff_as_of)) || !Array.isArray(artifact.levels_used)
          || !Array.isArray(artifact.drawings) || !Number.isFinite(artifact.adr?.value)
          || !Number.isFinite(artifact.adr?.anchor_globex_open)) {
        refuse("integrity", "Bridge levelset schema, session, instrument or cutoff disagrees with its manifest.");
      }
      if (clock(artifact.cutoff_as_of) > clock(request.asOf)) refuse("not-known-yet", "Bridge levelset cutoff is after the requested analysis time.");
      if (artifact.levels_used.some(level => !Number.isFinite(level.price))
          || artifact.drawings.some(d => d.type === "line" ? !Number.isFinite(d.price)
            : d.type !== "zone" || !Number.isFinite(d.low) || !Number.isFinite(d.high) || d.low! > d.high!)) {
        refuse("integrity", "Bridge levelset contains invalid drawing or level prices.");
      }
      return artifact;
    } catch (error) {
      if (error instanceof BridgeLevelsetSelectionError) throw error;
      refuse("integrity", "Bridge levelset files are missing, unreadable or malformed.");
    }
  };
}

export const loadBridgeLevelsetForRequest = createBridgeLevelsetReader(ARTIFACT_DIR);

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
