// Server-side gate for the prepared EYE migration (docs/47). Thin wrapper
// over the owner's data client (RLS applies): validation lives in
// lib/eye/model.ts, this module owns table access and maps SQLSTATEs to
// HTTP statuses. A missing table (migration not applied) is unavailable,
// never a partial read — the surface fails closed like the scenario gate.
import { eyeChangeRow, eyeItemRow, eyeRevisionRow, eyeRetirementUpdate, type EyeRetirementInput,} from "./model.ts";
import type { EyeChangeInput, EyeItemInput, EyeRevisionInput } from "./model.ts";
import { foldEyeChanges, foldEyeItems } from "./view.ts";
import type { EyeChangeView, EyeItemView } from "./view.ts";

export interface EyeDbError { code?: string; message?: string }

export interface EyeQuery extends PromiseLike<{ data: unknown; error: EyeDbError | null }> {
  eq(column: string, value: string): EyeQuery;
  neq(column: string, value: string): EyeQuery;
  select(columns?: string): EyeQuery;
  order(column: string, options?: { ascending?: boolean }): EyeQuery;
  limit(count: number): EyeQuery;
  maybeSingle(): PromiseLike<{ data: unknown; error: EyeDbError | null }>;
}

export interface EyeDb {
  from(table: string): {
    select(columns?: string): EyeQuery;
    insert(row: Record<string, unknown>): PromiseLike<{ data: unknown; error: EyeDbError | null }>;
    update(row: Record<string, unknown>): EyeQuery;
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

const ITEM_COLUMNS = "id,agent,category,priority,question,detail,options,artifact,status,seen_at,answered_at,created_at,retired_at,retired_by,superseded_by,retire_reason";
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

/** True when an EYE item with this id exists for the owner behind `db` (RLS
 *  scopes the read to that owner). The attachment pipeline's eye_items owner
 *  check (docs/35, docs/47 v1.1) goes through here so table access stays in
 *  this module — lib/agent never queries an EYE table directly (guard #185a).
 *  Fails closed: any error, including the migration not being applied, reads
 *  as "no such owner". */
export async function eyeItemExists(db: EyeDb, itemId: string): Promise<boolean> {
  const found = await fetchItem(db, itemId);
  return found.ok && found.value.exists;
}

/** Per-item history window: how many of an item's answers/revisions a
 *  read fetches. The fetch is newest-first, so the genuinely latest row
 *  is always inside the window; anything beyond it is reported through
 *  the truncation flags on the view, never silently dropped. */
export const EYE_HISTORY_CAP = 200;

interface ItemHistory { answers: unknown[]; revisions: unknown[]; answersTruncated: boolean; revisionsTruncated: boolean }

/**
 * Fetch one item's answers and revisions, latest revision first, one
 * row past the cap so truncation is detected rather than assumed.
 */
async function fetchItemHistory(db: EyeDb, itemId: string): Promise<EyeGateResult<ItemHistory>> {
  const answers = await db.from("mogmine_eye_answers").select(ANSWER_COLUMNS)
    .eq("item_id", itemId).order("revision", { ascending: false }).limit(EYE_HISTORY_CAP + 1);
  if (answers.error) return mapEyeError(answers.error, "eye answer read");
  const revisions = await db.from("mogmine_eye_revisions").select(REVISION_COLUMNS)
    .eq("item_id", itemId).order("revision", { ascending: false }).limit(EYE_HISTORY_CAP + 1);
  if (revisions.error) return mapEyeError(revisions.error, "eye revision read");
  const answerRows = Array.isArray(answers.data) ? answers.data : [];
  const revisionRows = Array.isArray(revisions.data) ? revisions.data : [];
  return {
    ok: true, status: 200,
    value: {
      answers: answerRows.slice(0, EYE_HISTORY_CAP),
      revisions: revisionRows.slice(0, EYE_HISTORY_CAP),
      answersTruncated: answerRows.length > EYE_HISTORY_CAP,
      revisionsTruncated: revisionRows.length > EYE_HISTORY_CAP,
    },
  };
}

/** The read-back agents learn from: items folded with his latest answer and every agent revision. */
export async function listEyeItems(db: EyeDb, limit: number): Promise<EyeGateResult<{ items: EyeItemView[] }>> {
  const items = await db.from("mogmine_eye_items").select(ITEM_COLUMNS)
    .order("created_at", { ascending: false }).limit(limit);
  if (items.error) return mapEyeError(items.error, "eye item list");
  const itemRows = Array.isArray(items.data) ? items.data : [];
  const answers: unknown[] = [];
  const revisions: unknown[] = [];
  const coverage = new Map<string, { answersTruncated: boolean; revisionsTruncated: boolean }>();
  for (const row of itemRows) {
    const itemId = isRecordRow(row) ? row.id : null;
    if (typeof itemId !== "string") continue;
    const history = await fetchItemHistory(db, itemId);
    if (!history.ok) return history;
    answers.push(...history.value.answers);
    revisions.push(...history.value.revisions);
    coverage.set(itemId, {
      answersTruncated: history.value.answersTruncated,
      revisionsTruncated: history.value.revisionsTruncated,
    });
  }
  const folded = foldEyeItems(items.data, answers, revisions, coverage);
  if (!folded) {
    return { ok: false, status: 502, code: "eye_malformed", message: "a stored eye row is malformed, so the queue is hidden rather than guessed at" };
  }
  return { ok: true, status: 200, value: { items: folded } };
}

function isRecordRow(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export async function showEyeItem(db: EyeDb, itemId: string): Promise<EyeGateResult<{ item: EyeItemView }>> {
  const item = await db.from("mogmine_eye_items").select(ITEM_COLUMNS).eq("id", itemId).maybeSingle();
  if (item.error) return mapEyeError(item.error, "eye item read");
  if (!item.data) return { ok: false, status: 404, code: "eye_item_not_found", message: `no eye item ${itemId}` };
  const history = await fetchItemHistory(db, itemId);
  if (!history.ok) return history;
  const coverage = new Map([[itemId, {
    answersTruncated: history.value.answersTruncated,
    revisionsTruncated: history.value.revisionsTruncated,
  }]]);
  const folded = foldEyeItems([item.data], history.value.answers, history.value.revisions, coverage);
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
  // The store allocates the revision number: read the current max and
  // insert max+1, retrying on a primary-key collision (23505) so two
  // agents revising at once both land, in some order, instead of the
  // loser getting a raw conflict it cannot act on.
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const latest = await db.from("mogmine_eye_revisions").select("revision")
      .eq("item_id", itemId).order("revision", { ascending: false }).limit(1);
    if (latest.error) return mapEyeError(latest.error, "eye revision read");
    const rows = Array.isArray(latest.data) ? latest.data : [];
    const first = rows[0] as { revision?: unknown } | undefined;
    const next = (typeof first?.revision === "number" ? first.revision : 0) + 1;
    const inserted = await db.from("mogmine_eye_revisions").insert(eyeRevisionRow(userId, itemId, next, input));
    if (!inserted.error) return { ok: true, status: 200, value: { revision: next } };
    if (inserted.error.code !== "23505") return mapEyeError(inserted.error, "eye revision insert");
  }
  return {
    ok: false, status: 409, code: "revision_conflict",
    message: "another revision landed first five times running; re-read the item and retry — your revision text is unchanged and safe to resend",
  };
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

/** Retire a superseded question (NerdOut 71): the item leaves the queue
 *  with a source link to what replaces it. Only the item row's status and
 *  retirement fields change — answers and revisions are append-only
 *  history and are never altered or deleted here. Retiring an already
 *  retired item is a 409, not a silent re-stamp. The status check and
 *  the write are one guarded update, so competing retirements produce
 *  exactly one receipt: the loser gets the 409 and the winner's audit
 *  fields stay on the row. Until the retirement migration is applied
 *  the update fails closed as eye_unavailable. */
export async function retireEyeItem(
  db: EyeDb, itemId: string, input: EyeRetirementInput,
): Promise<EyeGateResult<{ id: string; supersededBy: string }>> {
  const found = await db.from("mogmine_eye_items").select("status").eq("id", itemId).maybeSingle();
  if (found.error) return mapEyeError(found.error, "eye item lookup");
  if (found.data === null || found.data === undefined) {
    return { ok: false, status: 404, code: "eye_item_not_found", message: `no eye item ${itemId}` };
  }
  const status = (found.data as { status?: unknown }).status;
  if (status === "retired") {
    return { ok: false, status: 409, code: "already_retired", message: `eye item ${itemId} is already retired` };
  }
  // The write itself carries the not-retired guard, so two callers who
  // both read the item as live cannot both succeed: the database applies
  // the updates one at a time and only the first matches the guard. The
  // updated row must come back before success is acknowledged - a guard
  // that matched no row is a lost race (or a vanished item), never a
  // receipt for a retirement that did not happen.
  const updated = await db.from("mogmine_eye_items")
    .update(eyeRetirementUpdate(input, new Date().toISOString()))
    .eq("id", itemId)
    .neq("status", "retired")
    .select("id")
    .maybeSingle();
  if (updated.error) return mapEyeError(updated.error, "eye item retire");
  if (updated.data === null || updated.data === undefined) {
    const now = await db.from("mogmine_eye_items").select("status").eq("id", itemId).maybeSingle();
    if (now.error) return mapEyeError(now.error, "eye item lookup");
    if (now.data === null || now.data === undefined) {
      return { ok: false, status: 404, code: "eye_item_not_found", message: `no eye item ${itemId}` };
    }
    if ((now.data as { status?: unknown }).status === "retired") {
      return { ok: false, status: 409, code: "already_retired", message: `eye item ${itemId} is already retired` };
    }
    return { ok: false, status: 502, code: "eye_unavailable", message: `eye item ${itemId} retirement did not land` };
  }
  return { ok: true, status: 200, value: { id: itemId, supersededBy: input.supersededBy } };
}
