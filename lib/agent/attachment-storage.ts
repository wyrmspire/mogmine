// Owner-typed attachment storage (MM-W13 a-attach). Builds on the plan attachment bucket/table: `plan_id` is the
// owner id column for every owner type. Pure and injectable so the order of operations is testable.
import { isSafeAttachmentId, PLAN_ATTACHMENT_TABLE } from "./plan-attachment-storage.ts";

export const ATTACHMENT_OWNER_TYPES = ["plans", "journal_entries", "week_reviews", "goals", "memories", "playbooks"] as const;
export type AttachmentOwnerType = (typeof ATTACHMENT_OWNER_TYPES)[number];
export const MAX_MANIFEST_BYTES = 32 * 1024;
export const MAX_SVG_BYTES = 1024 * 1024;

export function isOwnerType(value: unknown): value is AttachmentOwnerType {
  return typeof value === "string" && (ATTACHMENT_OWNER_TYPES as readonly string[]).includes(value);
}

/** Command-layer collection backing each owner type; week_reviews has no collection yet, so it cannot be verified. */
export const OWNER_COLLECTION: Record<AttachmentOwnerType, string | null> = {
  plans: "plans", journal_entries: "journal_entries", goals: "goals", memories: "memories", playbooks: "playbooks", week_reviews: null,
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

export interface AttachmentRow {
  id: string; user_id: string; plan_id: string; owner_type: AttachmentOwnerType;
  kind: "chart_screenshot" | "chart_render"; storage_path: string; mime_type: string; byte_size: number;
  label: string; timeframe: string | null; captured_at: string; created_at?: string; manifest?: unknown;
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
}

type Failure = { ok: false; code: "invalid" | "not_found" | "storage" | "database"; message: string };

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

export async function listAttachments(db: AttachmentDb, owner: { owner_type: AttachmentOwnerType; owner_id: string }): Promise<{ ok: true; attachments: AttachmentRow[] } | Failure> {
  const res = await db.listByOwner(owner.owner_type, owner.owner_id);
  return res.error ? { ok: false, code: "database", message: res.error.message } : { ok: true, attachments: res.data ?? [] };
}

/** Deletes the object first, then the row, so a failed object removal never leaves an orphaned blob without its row. */
export async function deleteAttachment(db: AttachmentDb, objects: AttachmentObjects, id: string): Promise<{ ok: true } | Failure> {
  if (!isSafeAttachmentId(id)) return { ok: false, code: "invalid", message: "id must be a UUID." };
  const found = await db.getById(id);
  if (found.error) return { ok: false, code: "database", message: found.error.message };
  if (!found.data) return { ok: false, code: "not_found", message: "Attachment not found." };
  const removed = await objects.remove(found.data.storage_path);
  if (removed.error) return { ok: false, code: "storage", message: removed.error.message };
  const gone = await db.deleteById(id);
  return gone.error ? { ok: false, code: "database", message: gone.error.message } : { ok: true };
}

export interface SaveAttachmentInput {
  db: AttachmentDb; ownerExists: OwnerExists; userId: string; owner_type: AttachmentOwnerType; owner_id: string;
  id: string; mime_type: string; byte_size: number; captured_at: string; label?: string; timeframe?: string | null;
}

/** Registers the metadata row for a screenshot whose object the caller uploads through a signed URL (owner verified first). */
export async function saveAttachment(input: SaveAttachmentInput): Promise<{ ok: true; storage_path: string } | Failure> {
  const ext = input.mime_type === "image/png" ? "png" : input.mime_type === "image/webp" ? "webp" : input.mime_type === "image/jpeg" ? "jpg" : null;
  if (!ext || !isOwnerType(input.owner_type) || !input.owner_id.trim() || !isSafeAttachmentId(input.id)) return { ok: false, code: "invalid", message: "Invalid attachment." };
  if (!Number.isSafeInteger(input.byte_size) || input.byte_size <= 0 || input.byte_size > 5 * 1024 * 1024) return { ok: false, code: "invalid", message: "byte_size must be 1 byte to 5 MB." };
  if (!(await input.ownerExists(input.owner_type, input.owner_id))) return { ok: false, code: "not_found", message: `No ${input.owner_type} record with that owner_id.` };
  const path = ownerAttachmentPath(input.userId, input.id, ext);
  const inserted = await input.db.insert({
    id: input.id, user_id: input.userId, plan_id: input.owner_id, owner_type: input.owner_type, kind: "chart_screenshot",
    storage_path: path, mime_type: input.mime_type, byte_size: input.byte_size, label: (input.label ?? "Chart Screenshot").slice(0, 80),
    timeframe: input.timeframe?.slice(0, 20) ?? null, captured_at: input.captured_at,
  });
  return inserted.error ? { ok: false, code: "database", message: inserted.error.message } : { ok: true, storage_path: path };
}
