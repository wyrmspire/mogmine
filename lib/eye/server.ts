// Server-side gate for the prepared EYE migration (docs/47). Thin wrapper
// over the owner's data client (RLS applies): validation lives in
// lib/eye/model.ts, this module owns table access and maps SQLSTATEs to
// HTTP statuses. A missing table (migration not applied) is unavailable,
// never a partial read — the surface fails closed like the scenario gate.
import { eyeChangeRow, eyeItemRow, eyeRevisionRow } from "./model.ts";
import type { EyeChangeInput, EyeItemInput, EyeRevisionInput } from "./model.ts";
import { foldEyeChanges, foldEyeItems } from "./view.ts";
import type { EyeChangeView, EyeItemView } from "./view.ts";

export interface EyeDbError { code?: string; message?: string }

export interface EyeQuery extends PromiseLike<{ data: unknown; error: EyeDbError | null }> {
  eq(column: string, value: string): EyeQuery;
  order(column: string, options?: { ascending?: boolean }): EyeQuery;
  limit(count: number): EyeQuery;
  maybeSingle(): PromiseLike<{ data: unknown; error: EyeDbError | null }>;
}

export interface EyeDb {
  from(table: string): {
    select(columns?: string): EyeQuery;
    insert(row: Record<string, unknown>): PromiseLike<{ data: unknown; error: EyeDbError | null }>;
  };
}

export type EyeGateResult<T> =
  | { ok: true; status: 200; value: T }
  | { ok: false; status: 400 | 403 | 404 | 409 | 502; code: string; message: string };

function mapEyeError(error: EyeDbError, what: string): EyeGateResult<never> {
  const message = error.message ?? `${what} failed`;
  if (error.code === "23505") return { ok: false, status: 409, code: "already_exists", message };
  if (error.code === "42501") return { ok: false, status: 403, code: "not_allowed", message };
  if (error.code === "23514" || error.code === "23502" || error.code === "22023" || error.code === "23503") {
    return { ok: false, status: 400, code: "invalid_row", message };
  }
  // Migration not applied (42P01 / PGRST205) and everything else: unavailable, fail closed.
  return { ok: false, status: 502, code: "eye_unavailable", message };
}

const ITEM_COLUMNS = "id,agent,category,priority,question,detail,options,artifact,status,seen_at,answered_at,created_at";
const ANSWER_COLUMNS = "item_id,revision,choice,free_text,explanation,assistance,created_at";
const REVISION_COLUMNS = "item_id,revision,agent,body,ref,created_at";
const CHANGE_COLUMNS = "id,agent,title,body,ref_kind,ref,eye_item_id,created_at";

export async function submitEyeItem(db: EyeDb, userId: string, input: EyeItemInput): Promise<EyeGateResult<{ id: string }>> {
  const inserted = await db.from("mogmine_eye_items").insert(eyeItemRow(userId, input));
  if (inserted.error) return mapEyeError(inserted.error, "eye item insert");
  return { ok: true, status: 200, value: { id: input.id } };
}

async function fetchItem(db: EyeDb, itemId: string): Promise<EyeGateResult<{ exists: boolean }>> {
  const found = await db.from("mogmine_eye_items").select("id").eq("id", itemId).maybeSingle();
  if (found.error) return mapEyeError(found.error, "eye item lookup");
  return { ok: true, status: 200, value: { exists: found.data !== null && found.data !== undefined } };
}

/** The read-back agents learn from: items folded with his latest answer and every agent revision. */
export async function listEyeItems(db: EyeDb, limit: number): Promise<EyeGateResult<{ items: EyeItemView[] }>> {
  const items = await db.from("mogmine_eye_items").select(ITEM_COLUMNS)
    .order("created_at", { ascending: false }).limit(limit);
  if (items.error) return mapEyeError(items.error, "eye item list");
  const answers = await db.from("mogmine_eye_answers").select(ANSWER_COLUMNS)
    .order("created_at", { ascending: true }).limit(1000);
  if (answers.error) return mapEyeError(answers.error, "eye answer list");
  const revisions = await db.from("mogmine_eye_revisions").select(REVISION_COLUMNS)
    .order("created_at", { ascending: true }).limit(1000);
  if (revisions.error) return mapEyeError(revisions.error, "eye revision list");
  const folded = foldEyeItems(items.data, answers.data, revisions.data);
  if (!folded) {
    return { ok: false, status: 502, code: "eye_malformed", message: "a stored eye row is malformed, so the queue is hidden rather than guessed at" };
  }
  return { ok: true, status: 200, value: { items: folded } };
}

export async function showEyeItem(db: EyeDb, itemId: string): Promise<EyeGateResult<{ item: EyeItemView }>> {
  const item = await db.from("mogmine_eye_items").select(ITEM_COLUMNS).eq("id", itemId).maybeSingle();
  if (item.error) return mapEyeError(item.error, "eye item read");
  if (!item.data) return { ok: false, status: 404, code: "eye_item_not_found", message: `no eye item ${itemId}` };
  const answers = await db.from("mogmine_eye_answers").select(ANSWER_COLUMNS)
    .eq("item_id", itemId).order("revision", { ascending: true }).limit(200);
  if (answers.error) return mapEyeError(answers.error, "eye answer read");
  const revisions = await db.from("mogmine_eye_revisions").select(REVISION_COLUMNS)
    .eq("item_id", itemId).order("revision", { ascending: true }).limit(200);
  if (revisions.error) return mapEyeError(revisions.error, "eye revision read");
  const folded = foldEyeItems([item.data], answers.data, revisions.data);
  if (!folded || folded.length !== 1) {
    return { ok: false, status: 502, code: "eye_malformed", message: "a stored eye row is malformed, so the item is hidden rather than guessed at" };
  }
  return { ok: true, status: 200, value: { item: folded[0] } };
}

/** Append the agent's follow-up: what the software did about his answer. */
export async function appendEyeRevision(
  db: EyeDb, userId: string, itemId: string, input: EyeRevisionInput,
): Promise<EyeGateResult<{ revision: number }>> {
  const exists = await fetchItem(db, itemId);
  if (!exists.ok) return exists;
  if (!exists.value.exists) {
    return { ok: false, status: 404, code: "eye_item_not_found", message: `no eye item ${itemId}` };
  }
  const latest = await db.from("mogmine_eye_revisions").select("revision")
    .eq("item_id", itemId).order("revision", { ascending: false }).limit(1);
  if (latest.error) return mapEyeError(latest.error, "eye revision read");
  const rows = Array.isArray(latest.data) ? latest.data : [];
  const first = rows[0] as { revision?: unknown } | undefined;
  const next = (typeof first?.revision === "number" ? first.revision : 0) + 1;
  const inserted = await db.from("mogmine_eye_revisions").insert(eyeRevisionRow(userId, itemId, next, input));
  if (inserted.error) return mapEyeError(inserted.error, "eye revision insert");
  return { ok: true, status: 200, value: { revision: next } };
}

/** Post a bulletin-board change notice; the linked eye item must exist. */
export async function postEyeChange(db: EyeDb, userId: string, input: EyeChangeInput): Promise<EyeGateResult<{ id: string }>> {
  if (input.eyeItemId) {
    const exists = await fetchItem(db, input.eyeItemId);
    if (!exists.ok) return exists;
    if (!exists.value.exists) {
      return { ok: false, status: 404, code: "eye_item_not_found", message: `no eye item ${input.eyeItemId}` };
    }
  }
  const inserted = await db.from("mogmine_eye_changes").insert(eyeChangeRow(userId, input));
  if (inserted.error) return mapEyeError(inserted.error, "eye change insert");
  return { ok: true, status: 200, value: { id: input.id } };
}

export async function listEyeChanges(db: EyeDb, limit: number): Promise<EyeGateResult<{ changes: EyeChangeView[] }>> {
  const rows = await db.from("mogmine_eye_changes").select(CHANGE_COLUMNS)
    .order("created_at", { ascending: false }).limit(limit);
  if (rows.error) return mapEyeError(rows.error, "eye change list");
  const folded = foldEyeChanges(rows.data);
  if (!folded) {
    return { ok: false, status: 502, code: "eye_malformed", message: "a stored change row is malformed, so the board is hidden rather than guessed at" };
  }
  return { ok: true, status: 200, value: { changes: folded } };
}
