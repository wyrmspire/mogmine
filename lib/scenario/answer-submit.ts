// Answer-from-card, route side (docs/44): build the exact response payload
// the CLI and the agent API append ({action, note?, geometry?,
// corrects_revision?}), so the browser-computed SHA pin matches theirs and
// a correction travels the same way in every mode. Pure and client-safe:
// persistence.ts pulls node:crypto and cannot ship to the browser, so the
// action list is twinned here (keep in step with RESPONSE_ACTIONS there and
// the SQL check in the docs/43 migration).
import { geometryIssues, snapToTick } from "../chart-svg/drag-handles.ts";

export const ANSWER_ACTIONS = ["long", "short", "wait", "no-trade", "discuss"] as const;
export type AnswerAction = (typeof ANSWER_ACTIONS)[number];

export interface AnswerGeometry { entry: number; stop: number; target: number; tick: number }
export interface AnswerDraft {
  action: AnswerAction;
  note?: string;
  geometry?: AnswerGeometry;
  correctsRevision?: number;
}

export type AnswerPayloadResult =
  | { ok: true; payload: Record<string, unknown> }
  | { ok: false; error: string };

/** Validate a draft into the stored payload. Geometry is long/short only,
 *  all-or-none, on the tick grid, crossing refused — never clamped. */
export function buildAnswerPayload(draft: AnswerDraft): AnswerPayloadResult {
  const fail = (error: string): AnswerPayloadResult => ({ ok: false, error });
  if (!(ANSWER_ACTIONS as readonly string[]).includes(draft.action)) {
    return fail("Pick long, short, wait, no trade, or discuss.");
  }
  const note = draft.note?.trim() ? draft.note : undefined;
  if (note !== undefined && note.length > 4000) return fail("The note is too long (4,000 characters at most).");
  if (draft.correctsRevision !== undefined
    && (!Number.isInteger(draft.correctsRevision) || draft.correctsRevision < 1)) {
    return fail("A correction has to name the answer revision it corrects.");
  }
  let geometry: AnswerGeometry | undefined;
  if (draft.geometry !== undefined) {
    if (draft.action !== "long" && draft.action !== "short") {
      return fail(`${draft.action} carries no entry/stop/target.`);
    }
    const { entry, stop, target, tick } = draft.geometry;
    if (!Number.isFinite(tick) || tick <= 0) return fail("The tick size has to be a positive number.");
    const prices = { entry, stop, target };
    for (const [name, price] of Object.entries(prices)) {
      if (!Number.isFinite(price) || price <= 0) return fail(`Entry, stop and target all need a price (${name} is missing).`);
      if (snapToTick(price, tick) !== price) return fail(`The ${name} is off the ${tick} tick grid.`);
    }
    const issues = geometryIssues({ side: draft.action, entry, stop, target });
    if (issues.some((i) => i.startsWith("stop"))) {
      return fail(`The stop has to be ${draft.action === "long" ? "below" : "above"} your entry.`);
    }
    if (issues.length) return fail(`The target has to be ${draft.action === "long" ? "above" : "below"} your entry.`);
    geometry = { entry, stop, target, tick };
  }
  const payload: Record<string, unknown> = { action: draft.action };
  if (note !== undefined) payload.note = note;
  if (geometry) payload.geometry = geometry;
  if (draft.correctsRevision !== undefined) payload.corrects_revision = draft.correctsRevision;
  return { ok: true, payload };
}

/** Args for mogmine_scenario_append_revision (docs/43 RPC). */
export function appendRevisionArgs(
  scenarioId: string, expectedRevision: number, requestId: string,
  payload: Record<string, unknown>, payloadSha256: string,
): Record<string, unknown> {
  return {
    p_scenario_id: scenarioId,
    p_expected_revision: expectedRevision,
    p_request_id: requestId,
    p_kind: "response",
    p_payload: payload,
    p_payload_sha256: payloadSha256,
  };
}

export interface AppendReceipt { revision: number; payloadSha256: string; replayed: boolean }

/** Parse the RPC's one-row reply; anything else fails closed (null). */
export function parseAppendReceipt(data: unknown): AppendReceipt | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (typeof row !== "object" || row === null) return null;
  const r = row as Record<string, unknown>;
  if (!Number.isInteger(r.revision) || (r.revision as number) < 1) return null;
  if (typeof r.payload_sha256 !== "string" || !/^[0-9a-f]{64}$/.test(r.payload_sha256)) return null;
  if (typeof r.replayed !== "boolean") return null;
  return { revision: r.revision as number, payloadSha256: r.payload_sha256, replayed: r.replayed };
}

/** Plain-words mapping for append RPC errors; unknown stays honest. */
export function appendErrorMessage(error: { code?: string; message?: string } | null): string {
  if (!error) return "That answer couldn't be saved.";
  if (error.code === "40001") {
    return "This card changed since you opened it — close and reopen it, then answer against the newer revision.";
  }
  if (error.code === "23505") {
    return "That save id already landed with different content. Change something and save again.";
  }
  if (error.code === "42501") return "That card isn't yours to answer in this session.";
  if (error.code === "22023") return "The stored answer was refused as malformed — check the action and prices.";
  // Migration not applied yet (function/table missing): say so, don't guess.
  if (error.code === "PGRST202" || error.code === "42883" || error.code === "42P01" || error.code === "PGRST205") {
    return "Scenario storage isn't live yet — the prepared migration hasn't been applied, so answers can't be saved here yet.";
  }
  return "That answer couldn't be saved from this session.";
}

/** Last response revision in a revision list (the one a correction names),
 *  or null when no answer exists yet. Malformed rows fail closed: undefined. */
export function lastResponseRevision(rows: unknown): number | null | undefined {
  if (!Array.isArray(rows)) return undefined;
  let last: number | null = null;
  for (const row of rows) {
    if (typeof row !== "object" || row === null) return undefined;
    const r = row as Record<string, unknown>;
    if (!Number.isInteger(r.revision) || typeof r.kind !== "string") return undefined;
    if (r.kind === "response") last = Math.max(last ?? 0, r.revision as number);
  }
  return last;
}
