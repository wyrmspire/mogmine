// Lane B (docs/43): private scenario persistence contract.
//
// Pure, server-side logic mirroring the PREPARED (not applied) migration
// supabase/migrations/20261214030000_mogmine_scenario_persistence.sql:
//   - blind card and sealed reveal are separate objects, each SHA-256 pinned
//     over canonical JSON (shared with MogMech mogmech.runner export);
//   - revisions are append-only, hash-chained, optimistic-locked by
//     expectedRevision, and idempotent by requestId;
//   - reveal is gated on a durable response revision existing first
//     (answer-before-reveal, docs/39 invariant 1). The DB enforces the same
//     gate in mogmine_scenario_reveal(); this module is the app-side twin so
//     routes fail closed before touching the database and tests need no DB.
import { createHash } from "node:crypto";
import { canonicalJson } from "./canonical.ts";

export { canonicalJson } from "./canonical.ts";

export type JsonValue =
  | null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

export const SCENARIO_EXPORT_KIND = "mogmine.scenario-export";
export const REVISION_KINDS = ["scenario", "response", "review", "note"] as const;
export type RevisionKind = (typeof REVISION_KINDS)[number];
export const RESPONSE_ACTIONS = ["long", "short", "wait", "no-trade", "discuss"] as const;

/** Keys that must never appear inside a blind (decision-time) payload. */
export const BLIND_FORBIDDEN_KEYS = [
  "outcome", "reveal", "aftermath_bars", "replay_result", "net_points", "net_r", "exit_price",
] as const;

// Canonical JSON lives in ./canonical.ts (client-safe, one home for the
// browser answer form and this server contract); re-exported above.
export function canonicalSha256(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value), "utf8").digest("hex");
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function findBlindLeak(value: unknown, path = "$.blind"): string | null {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const hit = findBlindLeak(value[i], `${path}[${i}]`);
      if (hit) return hit;
    }
    return null;
  }
  if (!isRecord(value)) return null;
  for (const [key, item] of Object.entries(value)) {
    if ((BLIND_FORBIDDEN_KEYS as readonly string[]).includes(key)) return `${path}.${key}`;
    const hit = findBlindLeak(item, `${path}.${key}`);
    if (hit) return hit;
  }
  return null;
}

export interface ScenarioExport {
  schemaVersion: 1;
  kind: typeof SCENARIO_EXPORT_KIND;
  visibility: "private";
  policyVersion: string;
  decisionId: string;
  blind: Record<string, unknown>;
  blindSha256: string;
  reveal: Record<string, unknown>;
  revealSha256: string;
}

export type ParseResult =
  | { ok: true; value: ScenarioExport }
  | { ok: false; errors: string[] };

const SHA256_HEX = /^[0-9a-f]{64}$/;
const SESSION_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Qualify a random-moment draw's sampling provenance (mirrors MogMech
 * `validate_scenario_export`, same error strings). random-moment-v2 must
 * carry it inside the pinned blind record -- bars/tape hashes, eligible
 * pool, pack size, draw rank, session -- so the draw stays qualified
 * after import, when the sampler's CLI receipt is gone. v1 packs predate
 * provenance and stay valid; inconsistent provenance refuses wherever it
 * appears (rank beyond the pool, pack larger than eligible sessions).
 */
export function samplingProvenanceErrors(
  policyVersion: unknown,
  blind: Record<string, unknown>,
): string[] {
  const settings = isRecord(blind.settings) ? blind.settings : {};
  const provenance = settings.sampling_provenance;
  if (provenance === undefined || provenance === null) {
    return policyVersion === "random-moment-v2"
      ? ["$.blind.settings.sampling_provenance: required for " +
         "random-moment-v2 (sampling provenance must qualify the draw)"]
      : [];
  }
  const base = "$.blind.settings.sampling_provenance";
  if (!isRecord(provenance)) return [`${base}: must be an object`];
  const errors: string[] = [];
  if (policyVersion === "random-moment-v2" && !Number.isInteger(settings.seed)) {
    errors.push("$.blind.settings.seed: required integer for random-moment-v2");
  }
  if (typeof provenance.bars_sha256 !== "string" || !SHA256_HEX.test(provenance.bars_sha256)) {
    errors.push(`${base}.bars_sha256: must be a sha256 hex digest`);
  }
  const tapeHash = provenance.tape_sha256;
  if (tapeHash !== null && tapeHash !== undefined &&
      (typeof tapeHash !== "string" || !SHA256_HEX.test(tapeHash))) {
    errors.push(`${base}.tape_sha256: must be a sha256 hex digest or null`);
  }
  const counts: Record<string, number> = {};
  for (const field of ["eligible_moments", "eligible_sessions", "pack_count", "draw_rank"]) {
    const value = provenance[field];
    if (!Number.isInteger(value) || (value as number) < 1) {
      errors.push(`${base}.${field}: must be a positive integer`);
    } else {
      counts[field] = value as number;
    }
  }
  if (typeof provenance.session !== "string" || !SESSION_DATE.test(provenance.session)) {
    errors.push(`${base}.session: required (YYYY-MM-DD)`);
  }
  if (Object.keys(counts).length === 4) {
    if (counts.draw_rank > counts.eligible_moments) {
      errors.push(`${base}.draw_rank: exceeds eligible_moments`);
    }
    if (counts.pack_count > counts.eligible_sessions) {
      errors.push(`${base}.pack_count: exceeds eligible_sessions`);
    }
    if (counts.eligible_sessions > counts.eligible_moments) {
      errors.push(`${base}.eligible_sessions: exceeds eligible_moments`);
    }
  }
  return errors;
}

/** Fail-closed validator for a MogMech runner export envelope. */
export function parseScenarioExport(input: unknown): ParseResult {
  const errors: string[] = [];
  if (!isRecord(input)) return { ok: false, errors: ["$: export must be an object"] };
  if (input.schemaVersion !== 1) errors.push("$.schemaVersion: must be 1");
  if (input.kind !== SCENARIO_EXPORT_KIND) errors.push(`$.kind: must be ${SCENARIO_EXPORT_KIND}`);
  if (input.visibility !== "private") errors.push('$.visibility: must be "private"');
  if (typeof input.policyVersion !== "string" || !input.policyVersion) {
    errors.push("$.policyVersion: required (replay convention must be named)");
  }
  if (!isRecord(input.blind)) errors.push("$.blind: required object");
  if (!isRecord(input.reveal)) errors.push("$.reveal: required object");
  if (errors.length) return { ok: false, errors };

  const blind = input.blind as Record<string, unknown>;
  const reveal = input.reveal as Record<string, unknown>;
  const leak = findBlindLeak(blind);
  if (leak) errors.push(`${leak}: outcome key leaked into blind record`);
  if (typeof input.decisionId !== "string" || !input.decisionId) {
    errors.push("$.decisionId: required");
  } else {
    if (blind.decision_id !== input.decisionId) errors.push("$.blind.decision_id: must equal decisionId");
    if (reveal.decision_id !== input.decisionId) errors.push("$.reveal.decision_id: must equal decisionId");
  }
  if (input.blindSha256 !== canonicalSha256(blind)) errors.push("$.blindSha256: pin mismatch");
  if (input.revealSha256 !== canonicalSha256(reveal)) errors.push("$.revealSha256: pin mismatch");

  errors.push(...samplingProvenanceErrors(input.policyVersion, blind));

  const decisionMs = blind.decision_known_at_ms;
  if (typeof decisionMs === "number" && Array.isArray(blind.visible_bars)) {
    for (const bar of blind.visible_bars) {
      if (isRecord(bar) && typeof bar.epoch_ms === "number" && typeof bar.timeframe_minutes === "number"
        && bar.epoch_ms + bar.timeframe_minutes * 60_000 > decisionMs) {
        errors.push("$.blind.visible_bars: a visible bar ends after decision_known_at_ms (future leak)");
        break;
      }
    }
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, value: input as unknown as ScenarioExport };
}

/** DB rows for the prepared migration; blind and reveal never share a row. */
export function scenarioRows(id: string, exp: ScenarioExport) {
  return {
    scenario: {
      id,
      decision_id: exp.decisionId,
      policy_version: exp.policyVersion,
      blind: exp.blind,
      blind_sha256: exp.blindSha256,
      current_revision: 0,
    },
    reveal: {
      scenario_id: id,
      reveal: exp.reveal,
      reveal_sha256: exp.revealSha256,
    },
  };
}

/** What a scenario card may contain before reveal: blind only, no seal. */
export function cardPayload(id: string, exp: ScenarioExport) {
  const leak = findBlindLeak(exp.blind);
  if (leak) throw new Error(`card payload refused: ${leak} leaked into blind record`);
  return {
    id,
    decisionId: exp.decisionId,
    policyVersion: exp.policyVersion,
    blind: exp.blind,
    blindSha256: exp.blindSha256,
  };
}

export interface ScenarioRevision {
  scenarioId: string;
  revision: number;
  requestId: string;
  kind: RevisionKind;
  payload: Record<string, unknown>;
  payloadSha256: string;
  prevSha256: string | null;
}

export interface AppendRequest {
  scenarioId: string;
  expectedRevision: number;
  requestId: string;
  kind: RevisionKind;
  payload: Record<string, unknown>;
}

export type AppendResult =
  | { ok: true; revision: ScenarioRevision; replayed: boolean; chain: ScenarioRevision[] }
  | { ok: false; status: 400 | 409; code: string; message: string; currentRevision: number };

/**
 * Append one revision to a chain (pure twin of the SQL RPC).
 * Idempotency is checked BEFORE the optimistic lock: a retry of an already
 * landed request replays its original revision even though expectedRevision
 * is now stale; the same requestId with different content is a conflict.
 */
export function appendRevision(chain: readonly ScenarioRevision[], req: AppendRequest): AppendResult {
  const currentRevision = chain.length;
  const bad = (code: string, message: string): AppendResult =>
    ({ ok: false, status: 400, code, message, currentRevision });
  if (!req.scenarioId) return bad("missing_scenario", "scenarioId is required");
  if (!req.requestId || req.requestId.length > 200) return bad("missing_request_id", "requestId is required (<=200 chars)");
  if (!(REVISION_KINDS as readonly string[]).includes(req.kind)) return bad("bad_kind", `kind must be one of ${REVISION_KINDS.join("/")}`);
  if (!isRecord(req.payload)) return bad("bad_payload", "payload must be an object");
  if (req.kind === "response"
    && !(RESPONSE_ACTIONS as readonly string[]).includes(String(req.payload.action))) {
    return bad("bad_action", `response action must be one of ${RESPONSE_ACTIONS.join("/")}`);
  }

  const payloadSha256 = canonicalSha256(req.payload);
  const prior = chain.find((r) => r.requestId === req.requestId);
  if (prior) {
    if (prior.scenarioId === req.scenarioId && prior.kind === req.kind
      && prior.payloadSha256 === payloadSha256) {
      return { ok: true, revision: prior, replayed: true, chain: [...chain] };
    }
    return {
      ok: false, status: 409, code: "request_id_reused",
      message: "requestId already landed with different content", currentRevision,
    };
  }
  if (req.expectedRevision !== currentRevision) {
    return {
      ok: false, status: 409, code: "revision_conflict",
      message: `expectedRevision ${req.expectedRevision} != current ${currentRevision}`,
      currentRevision,
    };
  }
  const revision: ScenarioRevision = {
    scenarioId: req.scenarioId,
    revision: currentRevision + 1,
    requestId: req.requestId,
    kind: req.kind,
    payload: req.payload,
    payloadSha256,
    prevSha256: currentRevision ? chain[currentRevision - 1].payloadSha256 : null,
  };
  return { ok: true, revision, replayed: false, chain: [...chain, revision] };
}

/** Recompute every pin and link; a tampered or reordered chain fails. */
export function verifyChain(chain: readonly ScenarioRevision[]): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  const seen = new Set<string>();
  chain.forEach((r, i) => {
    if (r.revision !== i + 1) errors.push(`revision ${r.revision}: expected ${i + 1} (gap/reorder)`);
    if (seen.has(r.requestId)) errors.push(`requestId ${r.requestId}: duplicate`);
    seen.add(r.requestId);
    if (r.payloadSha256 !== canonicalSha256(r.payload)) errors.push(`revision ${r.revision}: payload SHA mismatch`);
    const prev = i ? chain[i - 1].payloadSha256 : null;
    if (r.prevSha256 !== prev) errors.push(`revision ${r.revision}: prevSha256 link broken`);
  });
  return { ok: errors.length === 0, errors };
}

export type RevealGate =
  | { allowed: true; responseRevision: number }
  | { allowed: false; status: 403; code: "answer_required"; message: string };

/** Answer-before-reveal: no durable response revision, no reveal. Ever. */
export function revealGate(chain: readonly ScenarioRevision[]): RevealGate {
  const response = chain.find((r) => r.kind === "response");
  if (!response) {
    return {
      allowed: false, status: 403, code: "answer_required",
      message: "Reveal refused: no durable response revision exists for this scenario yet.",
    };
  }
  return { allowed: true, responseRevision: response.revision };
}
