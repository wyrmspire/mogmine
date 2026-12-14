// Server-side gate client for the prepared scenario migration (docs/43).
// The database is the authority (sealed reveal table + definer RPCs); this
// thin wrapper is what a future app/scenario route calls, mapping SQLSTATEs
// to HTTP statuses. It never reads the reveal table directly — there is no
// grant for that — and it fails closed on any unexpected RPC error shape.
import { canonicalSha256, type AppendRequest } from "./persistence.ts";

export interface RpcError { code?: string; message?: string }
export interface RpcClient {
  rpc(name: string, args: Record<string, unknown>):
    PromiseLike<{ data: unknown; error: RpcError | null }>;
}

export type GateResult<T> =
  | { ok: true; status: 200; value: T }
  | { ok: false; status: 400 | 403 | 409 | 502; code: string; message: string };

function mapError(error: RpcError): GateResult<never> {
  const message = error.message ?? "scenario RPC failed";
  if (error.code === "40001") return { ok: false, status: 409, code: "revision_conflict", message };
  if (error.code === "23505") return { ok: false, status: 409, code: "request_id_reused", message };
  if (error.code === "22023") return { ok: false, status: 400, code: "invalid_request", message };
  if (error.code === "42501" && message.includes("answer_required")) {
    return { ok: false, status: 403, code: "answer_required", message };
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
