// Server-side gate client for the prepared scenario migration (docs/43).
// The database is the authority (sealed reveal table + definer RPCs); this
// thin wrapper is what a future app/scenario route calls, mapping SQLSTATEs
// to HTTP statuses. It never reads the reveal table directly — there is no
// grant for that — and it fails closed on any unexpected RPC error shape.
import {
  canonicalSha256, findBlindLeak, scenarioRows,
  type AppendRequest, type ScenarioExport,
} from "./persistence.ts";
import { rowsToRecord } from "./after-page.ts";
import type { ScenarioRecord } from "./after-page.ts";

export interface RpcError { code?: string; message?: string }
export interface RpcClient {
  rpc(name: string, args: Record<string, unknown>):
    PromiseLike<{ data: unknown; error: RpcError | null }>;
}

export type GateResult<T> =
  | { ok: true; status: 200; value: T }
  | { ok: false; status: 400 | 403 | 404 | 409 | 502; code: string; message: string };

/** The table slice import/show need. Owner RLS applies: scenarios are
 *  select+insert, reveals insert-only — the seal is never read here. */
export interface ScenarioTableClient {
  from(table: string): {
    select(columns?: string): {
      eq(column: string, value: string): {
        maybeSingle(): PromiseLike<{ data: unknown; error: RpcError | null }>;
        order(column: string, options?: { ascending?: boolean }): {
          limit(count: number): PromiseLike<{ data: unknown; error: RpcError | null }>;
        };
      };
      order(column: string, options?: { ascending?: boolean }): {
        limit(count: number): PromiseLike<{ data: unknown; error: RpcError | null }>;
      };
    };
    insert(row: Record<string, unknown>): PromiseLike<{ error: RpcError | null }>;
  };
}

function mapTableError(error: RpcError): GateResult<never> {
  const message = error.message ?? "scenario table write failed";
  if (error.code === "23505") return { ok: false, status: 409, code: "scenario_exists", message };
  if (error.code === "42501") return { ok: false, status: 403, code: "not_allowed", message };
  if (error.code === "23514" || error.code === "23502" || error.code === "22023") {
    return { ok: false, status: 400, code: "invalid_export", message };
  }
  // Migration not applied (42P01 / PGRST205) and everything else: unavailable, fail closed.
  return { ok: false, status: 502, code: "scenario_unavailable", message };
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Import one validated export envelope: blind row first (FK), then the
 * sealed reveal row. Create-only and resumable — a retry after a partial
 * import finds the same blind pin, skips to the seal insert, and a seal
 * already present replays (its pin cannot be re-read: insert-only grant,
 * by design). The same id with a different blind pin is a conflict, never
 * an overwrite.
 */
export async function importScenario(
  db: ScenarioTableClient, scenarioId: string, exp: ScenarioExport,
): Promise<GateResult<{
  replayed: boolean; currentRevision: number;
  /** The stored blind pin: verified against the existing row, or the row just inserted. */
  blindSha256: string;
  /**
   * The seal pin this call actually stored, or null when a seal already
   * existed. The insert-only grant cannot re-read a stored seal, so a
   * duplicate seal insert must never receipt the incoming envelope's pin —
   * it may not match the seal on file (same blind, different reveal).
   */
  revealSha256: string | null;
  sealReplayed: boolean;
}>> {
  const rows = scenarioRows(scenarioId, exp);
  const existing = await db.from("mogmine_scenarios")
    .select("id,decision_id,policy_version,blind_sha256,current_revision")
    .eq("id", scenarioId).maybeSingle();
  if (existing.error) return mapTableError(existing.error);
  let replayed = false;
  let currentRevision = 0;
  if (isRecord(existing.data)) {
    if (existing.data.decision_id !== exp.decisionId
      || existing.data.policy_version !== exp.policyVersion
      || existing.data.blind_sha256 !== exp.blindSha256) {
      return { ok: false, status: 409, code: "scenario_conflict", message: "scenario id already holds a different blind record" };
    }
    replayed = true;
    currentRevision = typeof existing.data.current_revision === "number" ? existing.data.current_revision : 0;
  } else {
    const inserted = await db.from("mogmine_scenarios").insert(rows.scenario);
    if (inserted.error) return mapTableError(inserted.error);
  }
  const seal = await db.from("mogmine_scenario_reveals").insert(rows.reveal);
  if (seal.error && seal.error.code !== "23505") return mapTableError(seal.error);
  const sealReplayed = seal.error !== null;
  if (sealReplayed) replayed = true;
  return {
    ok: true, status: 200,
    value: {
      replayed, currentRevision,
      blindSha256: exp.blindSha256,
      revealSha256: sealReplayed ? null : exp.revealSha256,
      sealReplayed,
    },
  };
}

/** Blind card for one scenario: pin re-checked and leak-scanned before it
 *  leaves, so a tampered row fails closed instead of rendering. */
export async function showScenario(
  db: ScenarioTableClient, scenarioId: string,
): Promise<GateResult<{
  decisionId: string; policyVersion: string;
  blind: Record<string, unknown>; blindSha256: string; currentRevision: number;
}>> {
  const { data, error } = await db.from("mogmine_scenarios")
    .select("id,decision_id,policy_version,blind,blind_sha256,current_revision")
    .eq("id", scenarioId).maybeSingle();
  if (error) return mapTableError(error);
  if (!isRecord(data)) {
    return { ok: false, status: 404, code: "scenario_not_found", message: "no scenario with that id" };
  }
  if (!isRecord(data.blind) || typeof data.blind_sha256 !== "string"
    || typeof data.decision_id !== "string" || typeof data.policy_version !== "string") {
    return { ok: false, status: 502, code: "scenario_row_invalid", message: "stored scenario row is malformed" };
  }
  if (canonicalSha256(data.blind) !== data.blind_sha256) {
    return { ok: false, status: 502, code: "blind_sha_mismatch", message: "stored blind record failed its SHA pin" };
  }
  const leak = findBlindLeak(data.blind);
  if (leak) return { ok: false, status: 502, code: "blind_leak", message: `stored blind record leaked ${leak}` };
  return {
    ok: true, status: 200,
    value: {
      decisionId: data.decision_id,
      policyVersion: data.policy_version,
      blind: data.blind,
      blindSha256: data.blind_sha256,
      currentRevision: typeof data.current_revision === "number" ? data.current_revision : 0,
    },
  };
}

export interface ScenarioInboxItem {
  id: string; decisionId: string; policyVersion: string;
  blindSha256: string; currentRevision: number;
  /** No response revision yet: this card is awaiting judgment (docs/45 inbox). */
  awaitingJudgment: boolean; createdAt: string | null;
}

/**
 * The read-only inbox (docs/45 §4, first slice): every imported scenario,
 * newest first, identity + revision state only — never blind bodies, never
 * outcome bytes. `awaitingJudgment` is revision 0 (no answer landed yet);
 * answering still goes through the append RPC, so a correction travels as a
 * new revision and this list simply shows the revision move.
 */
export async function listScenarios(
  db: ScenarioTableClient, limit = 50,
): Promise<GateResult<{ items: ScenarioInboxItem[] }>> {
  const capped = Math.min(200, Math.max(1, Math.floor(limit) || 50));
  const { data, error } = await db.from("mogmine_scenarios")
    .select("id,decision_id,policy_version,blind_sha256,current_revision,created_at")
    .order("created_at", { ascending: false }).limit(capped);
  if (error) return mapTableError(error);
  if (!Array.isArray(data)) {
    return { ok: false, status: 502, code: "scenario_row_invalid", message: "scenario list returned no rows" };
  }
  const items: ScenarioInboxItem[] = [];
  for (const row of data) {
    if (!isRecord(row) || typeof row.id !== "string" || typeof row.decision_id !== "string"
      || typeof row.policy_version !== "string" || typeof row.blind_sha256 !== "string") {
      return { ok: false, status: 502, code: "scenario_row_invalid", message: "stored scenario row is malformed" };
    }
    const currentRevision = typeof row.current_revision === "number" ? row.current_revision : 0;
    items.push({
      id: row.id, decisionId: row.decision_id, policyVersion: row.policy_version,
      blindSha256: row.blind_sha256, currentRevision,
      awaitingJudgment: currentRevision === 0,
      createdAt: typeof row.created_at === "string" ? row.created_at : null,
    });
  }
  return { ok: true, status: 200, value: { items } };
}

/**
 * The after-page record for agents (docs/44): his call, corrections, and
 * review folded from the revision chain by the same pure fold the route
 * renders (after-page.ts), so an agent reads exactly what the card shows.
 * Only response/review payloads surface; the sealed reveal is never read
 * here. Unknown scenario is 404 (an empty record is a real unanswered
 * card, not a missing one); a malformed or truncated chain fails closed
 * rather than presenting a partial record as the whole.
 */
export async function recordScenario(
  db: ScenarioTableClient, scenarioId: string,
): Promise<GateResult<{ record: ScenarioRecord; currentRevision: number }>> {
  const head = await db.from("mogmine_scenarios")
    .select("id,current_revision").eq("id", scenarioId).maybeSingle();
  if (head.error) return mapTableError(head.error);
  if (!isRecord(head.data)) {
    return { ok: false, status: 404, code: "scenario_not_found", message: "no scenario with that id" };
  }
  const currentRevision = typeof head.data.current_revision === "number"
    ? head.data.current_revision : 0;
  const { data, error } = await db.from("mogmine_scenario_revisions")
    .select("revision,kind,payload,created_at").eq("scenario_id", scenarioId)
    .order("revision", { ascending: true }).limit(200);
  if (error) return mapTableError(error);
  if (!Array.isArray(data) || data.length !== currentRevision) {
    return { ok: false, status: 502, code: "record_incomplete",
      message: "revision chain does not match the scenario head; record not shown" };
  }
  const record = rowsToRecord(data);
  if (!record) {
    return { ok: false, status: 502, code: "record_invalid",
      message: "stored revision chain is malformed; record not shown" };
  }
  return { ok: true, status: 200, value: { record, currentRevision } };
}

function mapError(error: RpcError): GateResult<never> {
  const message = error.message ?? "scenario RPC failed";
  if (error.code === "40001") return { ok: false, status: 409, code: "revision_conflict", message };
  if (error.code === "23505") return { ok: false, status: 409, code: "request_id_reused", message };
  if (error.code === "22023") return { ok: false, status: 400, code: "invalid_request", message };
  if (error.code === "42501" && message.includes("answer_required")) {
    return { ok: false, status: 403, code: "answer_required", message };
  }
  if (error.code === "42501" && message.includes("reveal_required")) {
    return { ok: false, status: 403, code: "reveal_required", message };
  }
  if (error.code === "42501") return { ok: false, status: 403, code: "not_allowed", message };
  return { ok: false, status: 502, code: "rpc_failed", message };
}

function firstRow(data: unknown): Record<string, unknown> | null {
  if (Array.isArray(data) && data.length && typeof data[0] === "object" && data[0] !== null) {
    return data[0] as Record<string, unknown>;
  }
  return null;
}

export async function appendRevisionRpc(
  db: RpcClient, req: AppendRequest,
): Promise<GateResult<{ revision: number; payloadSha256: string; replayed: boolean }>> {
  const { data, error } = await db.rpc("mogmine_scenario_append_revision", {
    p_scenario_id: req.scenarioId,
    p_expected_revision: req.expectedRevision,
    p_request_id: req.requestId,
    p_kind: req.kind,
    p_payload: req.payload,
    p_payload_sha256: canonicalSha256(req.payload),
  });
  if (error) return mapError(error);
  const row = firstRow(data);
  if (!row || typeof row.revision !== "number" || typeof row.payload_sha256 !== "string") {
    return { ok: false, status: 502, code: "rpc_failed", message: "append RPC returned no revision row" };
  }
  return {
    ok: true, status: 200,
    value: { revision: row.revision, payloadSha256: row.payload_sha256, replayed: row.replayed === true },
  };
}

/** Answer-before-reveal: the RPC refuses (403 answer_required) until a
 *  durable response revision exists. There is no other read path. */
export async function revealScenarioRpc(
  db: RpcClient, scenarioId: string,
): Promise<GateResult<{ reveal: Record<string, unknown>; revealSha256: string; responseRevision: number }>> {
  const { data, error } = await db.rpc("mogmine_scenario_reveal", { p_scenario_id: scenarioId });
  if (error) return mapError(error);
  const row = firstRow(data);
  if (!row || typeof row.reveal !== "object" || row.reveal === null
    || typeof row.reveal_sha256 !== "string" || typeof row.response_revision !== "number") {
    return { ok: false, status: 502, code: "rpc_failed", message: "reveal RPC returned no reveal row" };
  }
  // Re-pin before handing the outcome to any caller.
  if (canonicalSha256(row.reveal) !== row.reveal_sha256) {
    return { ok: false, status: 502, code: "reveal_sha_mismatch", message: "sealed reveal failed its SHA pin" };
  }
  return {
    ok: true, status: 200,
    value: {
      reveal: row.reveal as Record<string, unknown>,
      revealSha256: row.reveal_sha256,
      responseRevision: row.response_revision,
    },
  };
}
