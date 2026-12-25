// Owner-typed attachment storage (MM-W13 a-attach; lifecycle MM-W14 lane A). Builds on the plan attachment
// bucket/table: `plan_id` is the owner id column for every owner type. Pure and injectable so the order of
// operations is testable.
//
// Canonical rule (docs/35 §4, D-017): rows in this table are the ONLY authoritative attachment relationship.
// A screenshot upload is two-phase: `beginAttachmentUpload` validates and names the object (the attachment is
// `pending` — no row exists, so no reader can see it), and `confirmAttachmentUpload` inserts the row only after
// the object is confirmed in storage. A row therefore always means `ready`. Chart renders are uploaded by the
// server before their row is inserted, so they are born ready too. (A literal `status` column would need a
// migration; the pending state lives in this handshake instead — see the W14 handoff.)
import { isSafeAttachmentId, PLAN_ATTACHMENT_TABLE } from "./plan-attachment-storage.ts";

export const ATTACHMENT_OWNER_TYPES = ["plans", "journal_entries", "daily_reviews", "week_reviews", "goals", "memories", "playbooks", "eye_items", "swipe_decks"] as const;
export type AttachmentOwnerType = (typeof ATTACHMENT_OWNER_TYPES)[number];
export const MAX_MANIFEST_BYTES = 32 * 1024;
export const MAX_SVG_BYTES = 1024 * 1024;

export function isOwnerType(value: unknown): value is AttachmentOwnerType {
  return typeof value === "string" && (ATTACHMENT_OWNER_TYPES as readonly string[]).includes(value);
}

/** Command-layer collection backing each owner type. */
export const OWNER_COLLECTION: Record<AttachmentOwnerType, string | null> = {
  plans: "plans", journal_entries: "journal_entries", daily_reviews: "daily_reviews", goals: "goals", memories: "memories", playbooks: "playbooks", week_reviews: "week_reviews",
  // EYE items live in mogmine_eye_items (docs/47), not a journal collection: the route
  // kit checks that table directly instead of going through journal commands.
  eye_items: null,
  // Swipe decks live in mogmine_swipe_decks (trainer durable store), keyed by
  // "<deck_id>:<deck_version>": the route kit checks that table directly too.
  swipe_decks: null,
};

/** True when `ownerId` exists for this user. Implemented over `createJournalCommands(...).read` by callers. */
export type OwnerExists = (ownerType: AttachmentOwnerType, ownerId: string) => Promise<boolean>;

export function commandsOwnerExists(commands: { read(key: never, id: string): PromiseLike<{ ok: boolean }> }): OwnerExists {
  return async (ownerType, ownerId) => {
    const collection = OWNER_COLLECTION[ownerType];
    if (!collection) return false;
    return (await commands.read(collection as never, ownerId)).ok;
  };
}

/** Refuses anything the chart renderer never emits: scripts, event handlers, javascript: URLs, foreignObject. */
export function sanitizeSvg(svg: string): { ok: true; svg: string } | { ok: false; reason: string } {
  if (typeof svg !== "string" || !svg.trim()) return { ok: false, reason: "The SVG is empty." };
  if (new TextEncoder().encode(svg).length > MAX_SVG_BYTES) return { ok: false, reason: "The SVG is too large." };
  if (!/^\s*(<\?xml[^>]*\?>\s*)?<svg[\s>]/i.test(svg)) return { ok: false, reason: "Not an SVG document." };
  if (/<\s*script/i.test(svg)) return { ok: false, reason: "SVG contains a script." };
  if (/<\s*foreignObject/i.test(svg)) return { ok: false, reason: "SVG contains foreignObject." };
  if (/[\s"'/]on[a-z]+\s*=/i.test(svg)) return { ok: false, reason: "SVG contains an event handler." };
  if (/javascript\s*:/i.test(svg)) return { ok: false, reason: "SVG contains a javascript: URL." };
  return { ok: true, svg };
}

export type AttachmentStatus = "pending" | "ready";

export interface AttachmentRow {
  id: string; user_id: string; plan_id: string; owner_type: AttachmentOwnerType;
  kind: "chart_screenshot" | "chart_render"; storage_path: string; mime_type: string; byte_size: number;
  label: string; timeframe: string | null; captured_at: string; created_at?: string; manifest?: unknown;
  /** Rows exist only once their object is confirmed, so a stored row is always `ready` (stamped on read). */
  status?: "ready";
}

export interface AttachmentDb {
  insert(row: Record<string, unknown>): PromiseLike<{ error: { message: string } | null }>;
  listByOwner(ownerType: AttachmentOwnerType, ownerId: string): PromiseLike<{ data: AttachmentRow[] | null; error: { message: string } | null }>;
  getById(id: string): PromiseLike<{ data: AttachmentRow | null; error: { message: string } | null }>;
  deleteById(id: string): PromiseLike<{ error: { message: string } | null }>;
}

export interface AttachmentObjects {
  upload(path: string, body: Uint8Array | Blob, contentType: string): PromiseLike<{ error: { message: string } | null }>;
  remove(path: string): PromiseLike<{ error: { message: string } | null }>;
  exists(path: string): PromiseLike<{ exists: boolean; error: { message: string } | null }>;
}

type Failure = { ok: false; code: "invalid" | "not_found" | "pending" | "conflict" | "storage" | "database"; message: string };

/** Wraps a Supabase-style client (user session or service) as the small table interface above. */
export function attachmentDbFrom(client: { from(table: string): unknown }): AttachmentDb {
  const table = () => client.from(PLAN_ATTACHMENT_TABLE) as {
    insert(v: Record<string, unknown>): PromiseLike<{ error: { message: string } | null }>;
    select(c: string): { eq(c: string, v: string): { eq(c: string, v: string): { order(c: string, o: { ascending: boolean }): PromiseLike<{ data: AttachmentRow[] | null; error: { message: string } | null }> }; maybeSingle(): PromiseLike<{ data: AttachmentRow | null; error: { message: string } | null }> } };
    delete(): { eq(c: string, v: string): PromiseLike<{ error: { message: string } | null }> };
  };
  return {
    insert: (row) => table().insert(row),
    listByOwner: (ownerType, ownerId) => table().select("*").eq("owner_type", ownerType).eq("plan_id", ownerId).order("created_at", { ascending: true }),
    getById: (id) => table().select("*").eq("id", id).maybeSingle(),
    deleteById: (id) => table().delete().eq("id", id),
  };
}

export function ownerAttachmentPath(userId: string, id: string, ext: "png" | "jpg" | "webp" | "svg"): string {
  if (!isSafeAttachmentId(id)) throw new Error("unsafe attachment id");
  return `${userId}/${id}.${ext}`;
}

export interface SaveChartAttachmentInput {
  db: AttachmentDb; objects: AttachmentObjects; ownerExists: OwnerExists; userId: string;
  owner_type: AttachmentOwnerType; owner_id: string; svg: string; manifest: unknown;
  label?: string; now?: () => string; newId?: () => string;
}

/** Stores a rendered chart SVG: sanitize, verify the owner, upload the object, then insert the row (removing the object if the row fails). */
export async function saveChartAttachment(input: SaveChartAttachmentInput): Promise<{ ok: true; attachment_id: string } | Failure> {
  if (!isOwnerType(input.owner_type) || !input.owner_id.trim()) return { ok: false, code: "invalid", message: "owner_type and owner_id are required." };
  const clean = sanitizeSvg(input.svg);
  if (!clean.ok) return { ok: false, code: "invalid", message: clean.reason };
  const manifestJson = JSON.stringify(input.manifest ?? null);
  if (!input.manifest || typeof input.manifest !== "object" || Array.isArray(input.manifest)) return { ok: false, code: "invalid", message: "manifest must be an object." };
  if (new TextEncoder().encode(manifestJson).length > MAX_MANIFEST_BYTES) return { ok: false, code: "invalid", message: "manifest exceeds 32 KB." };
  if (!(await input.ownerExists(input.owner_type, input.owner_id))) return { ok: false, code: "not_found", message: `No ${input.owner_type} record with that owner_id.` };
  const id = (input.newId ?? (() => crypto.randomUUID()))();
  const bytes = new TextEncoder().encode(clean.svg);
  const path = ownerAttachmentPath(input.userId, id, "svg");
  const up = await input.objects.upload(path, bytes, "image/svg+xml");
  if (up.error) return { ok: false, code: "storage", message: up.error.message };
  const inserted = await input.db.insert({
    id, user_id: input.userId, plan_id: input.owner_id, owner_type: input.owner_type, kind: "chart_render",
    storage_path: path, mime_type: "image/svg+xml", byte_size: bytes.length, label: (input.label ?? "Chart").slice(0, 80),
    manifest: input.manifest, captured_at: (input.now ?? (() => new Date().toISOString()))(),
  });
  if (inserted.error) {
    await input.objects.remove(path);
    return { ok: false, code: "database", message: inserted.error.message };
  }
  return { ok: true, attachment_id: id };
}

/** Readers only ever see rows, and rows are only written once their object is confirmed: every row is `ready`. */
export async function listAttachments(db: AttachmentDb, owner: { owner_type: AttachmentOwnerType; owner_id: string }): Promise<{ ok: true; attachments: AttachmentRow[] } | Failure> {
  const res = await db.listByOwner(owner.owner_type, owner.owner_id);
  return res.error
    ? { ok: false, code: "database", message: res.error.message }
    : { ok: true, attachments: (res.data ?? []).map((row) => ({ ...row, status: "ready" as const })) };
}

/**
 * Deletes an attachment. The ROW deletion is authoritative (docs/35 §4): once the row is gone the attachment
 * no longer exists for any reader. The stored object is removed afterwards and its outcome is reported
 * honestly (`object_removed: false` plus the error) instead of blocking or hiding the delete.
 */
export async function deleteAttachment(db: AttachmentDb, objects: AttachmentObjects, id: string): Promise<{ ok: true; object_removed: boolean; object_error?: string } | Failure> {
  if (!isSafeAttachmentId(id)) return { ok: false, code: "invalid", message: "id must be a UUID." };
  const found = await db.getById(id);
  if (found.error) return { ok: false, code: "database", message: found.error.message };
  if (!found.data) return { ok: false, code: "not_found", message: "Attachment not found." };
  const gone = await db.deleteById(id);
  if (gone.error) return { ok: false, code: "database", message: gone.error.message };
  const removed = await objects.remove(found.data.storage_path);
  return removed.error
    ? { ok: true, object_removed: false, object_error: removed.error.message }
    : { ok: true, object_removed: true };
}

export interface BeginAttachmentInput {
  ownerExists: OwnerExists; userId: string; owner_type: AttachmentOwnerType; owner_id: string;
  id: string; mime_type: string; byte_size: number;
  /** When supplied, a retry of an already-confirmed capture reports `ready` instead of re-issuing `pending`. */
  db?: AttachmentDb;
}

/** The row for this id, classified against the capture being retried: same capture, a different one, or none. */
async function existingCapture(db: AttachmentDb, input: BeginAttachmentInput, path: string):
  Promise<{ kind: "same" } | { kind: "different" } | { kind: "none" } | Failure> {
  const found = await db.getById(input.id);
  if (found.error) return { ok: false, code: "database", message: found.error.message };
  if (!found.data) return { kind: "none" };
  const row = found.data;
  const same = row.user_id === input.userId && row.owner_type === input.owner_type
    && row.plan_id === input.owner_id && row.storage_path === path;
  return same ? { kind: "same" } : { kind: "different" };
}

const idTaken: Failure = { ok: false, code: "conflict", message: "That attachment id already belongs to a different capture; reconcile by id before retrying." };

type ScreenshotExt = "png" | "jpg" | "webp";

function screenshotExt(mimeType: string): ScreenshotExt | null {
  return mimeType === "image/png" ? "png" : mimeType === "image/webp" ? "webp" : mimeType === "image/jpeg" ? "jpg" : null;
}

/** Shared validation for both upload phases: shape, size, and that the owner record exists for this user. */
async function checkScreenshot(input: BeginAttachmentInput): Promise<{ ok: true; ext: ScreenshotExt } | Failure> {
  const ext = screenshotExt(input.mime_type);
  if (!ext || !isOwnerType(input.owner_type) || !input.owner_id.trim() || !isSafeAttachmentId(input.id)) return { ok: false, code: "invalid", message: "Invalid attachment." };
  if (!Number.isSafeInteger(input.byte_size) || input.byte_size <= 0 || input.byte_size > 5 * 1024 * 1024) return { ok: false, code: "invalid", message: "byte_size must be 1 byte to 5 MB." };
  if (!(await input.ownerExists(input.owner_type, input.owner_id))) return { ok: false, code: "not_found", message: `No ${input.owner_type} record with that owner_id.` };
  return { ok: true, ext };
}

/**
 * Phase 1 — `pending`. Validates the screenshot and names its storage path. Writes NO row: until the caller
 * uploads the object and confirms, the attachment is invisible to every reader.
 */
export async function beginAttachmentUpload(input: BeginAttachmentInput):
  Promise<{ ok: true; storage_path: string; status: "pending" | "ready"; already_confirmed?: true } | Failure> {
  const check = await checkScreenshot(input);
  if (!check.ok) return check;
  const storage_path = ownerAttachmentPath(input.userId, input.id, check.ext);
  if (input.db) {
    const existing = await existingCapture(input.db, input, storage_path);
    if ("ok" in existing) return existing;
    if (existing.kind === "different") return idTaken;
    if (existing.kind === "same") return { ok: true, storage_path, status: "ready", already_confirmed: true };
  }
  return { ok: true, storage_path, status: "pending" };
}

export interface ConfirmAttachmentInput extends BeginAttachmentInput {
  db: AttachmentDb; objects: AttachmentObjects; captured_at: string; label?: string; timeframe?: string | null;
}

/**
 * Phase 2 — `ready`. Inserts the metadata row, but only once the object is confirmed present in storage.
 * If the object is not there yet the attachment stays `pending` (code "pending") and no row is written.
 */
export async function confirmAttachmentUpload(input: ConfirmAttachmentInput):
  Promise<{ ok: true; attachment_id: string; status: "ready"; already_confirmed?: true } | Failure> {
  const check = await checkScreenshot(input);
  if (!check.ok) return check;
  const path = ownerAttachmentPath(input.userId, input.id, check.ext);
  // Idempotent confirm: a lost confirm response retries to the same ready receipt, never a duplicate or an error.
  const existing = await existingCapture(input.db, input, path);
  if ("ok" in existing) return existing;
  if (existing.kind === "different") return idTaken;
  if (existing.kind === "same") return { ok: true, attachment_id: input.id, status: "ready", already_confirmed: true };
  const found = await input.objects.exists(path);
  if (found.error) return { ok: false, code: "storage", message: found.error.message };
  if (!found.exists) return { ok: false, code: "pending", message: "The uploaded file is not in storage yet; the attachment stays pending." };
  const inserted = await input.db.insert({
    id: input.id, user_id: input.userId, plan_id: input.owner_id, owner_type: input.owner_type, kind: "chart_screenshot",
    storage_path: path, mime_type: input.mime_type, byte_size: input.byte_size, label: (input.label ?? "Chart Screenshot").slice(0, 80),
    timeframe: input.timeframe?.slice(0, 20) ?? null, captured_at: input.captured_at,
  });
  if (!inserted.error) return { ok: true, attachment_id: input.id, status: "ready" };
  // A concurrent confirm may have won the insert; reconcile by id before reporting failure.
  const raced = await existingCapture(input.db, input, path);
  if (!("ok" in raced) && raced.kind === "same") return { ok: true, attachment_id: input.id, status: "ready", already_confirmed: true };
  if (!("ok" in raced) && raced.kind === "different") return idTaken;
  return { ok: false, code: "database", message: inserted.error.message };
}

/**
 * Cleans up a `pending` upload that failed or was abandoned: removes the object at its path if one was
 * uploaded. No row exists yet, so ready attachments are never touched.
 */
export async function discardPendingUpload(objects: AttachmentObjects, input: { userId: string; id: string; mime_type: string; db?: AttachmentDb }): Promise<{ ok: true } | Failure> {
  const ext = screenshotExt(input.mime_type);
  if (!ext || !isSafeAttachmentId(input.id)) return { ok: false, code: "invalid", message: "Invalid attachment." };
  // A confirmed (ready) attachment is never discardable: after an uncertain confirm, reconcile by id first.
  if (input.db) {
    const found = await input.db.getById(input.id);
    if (found.error) return { ok: false, code: "database", message: found.error.message };
    if (found.data) return { ok: false, code: "conflict", message: "That attachment is already confirmed (ready); discard only abandons pending uploads. Use delete to remove it." };
  }
  const removed = await objects.remove(ownerAttachmentPath(input.userId, input.id, ext));
  return removed.error ? { ok: false, code: "storage", message: removed.error.message } : { ok: true };
}
