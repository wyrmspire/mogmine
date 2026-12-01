// Browser-side plan screenshot storage (RM-P7). The signed-in browser uploads straight to the private
// `mogmine-plan-attachments` bucket with its own session, then inserts the metadata row. The plan record only ever
// holds metadata, and only after BOTH steps succeeded, so a plan can never reference a missing object.
// Pure and injectable: the Supabase client is passed in, so the flow is testable with a fake.
import {
  ALLOWED_ATTACHMENT_MIME_TYPES,
  MAX_ATTACHMENT_BYTE_SIZE,
  type AllowedAttachmentMimeType,
  type PlanAttachment,
} from "./plan-attachments.ts";
import {
  attachmentPath,
  PLAN_ATTACHMENT_BUCKET,
  PLAN_ATTACHMENT_TABLE,
  PLAN_ATTACHMENT_URL_TTL_SECONDS,
} from "./agent/plan-attachment-storage.ts";

export interface AttachmentFileLike {
  name: string;
  type: string;
  size: number;
}

/** The slice of the Supabase client the flow uses. */
export interface AttachmentBackend {
  userId: string;
  upload(path: string, file: Blob, contentType: string): Promise<{ error: { message: string } | null }>;
  insertRow(row: Record<string, unknown>): Promise<{ error: { message: string } | null }>;
  signedUrl(path: string, expiresIn: number): Promise<{ url: string | null; error: { message: string } | null }>;
  /** Owner-typed extras (journal, goals, ...). Optional so older fakes keep working. */
  listRows?(ownerType: string, ownerId: string): Promise<{ rows: StoredAttachmentRow[]; error: { message: string } | null }>;
  removeObject?(path: string): Promise<{ error: { message: string } | null }>;
  deleteRow?(id: string): Promise<{ error: { message: string } | null }>;
}

export interface StoredAttachmentRow {
  id: string; kind: string; label: string; mime_type: string; byte_size: number; storage_path: string; captured_at: string;
}

/** Deletes the stored object first, then its row, so a failure never leaves a row pointing at nothing. */
export async function deleteStoredAttachment(
  backend: AttachmentBackend, row: { id: string; storage_path: string },
): Promise<{ ok: true } | { ok: false; message: string }> {
  if (!backend.removeObject || !backend.deleteRow) return { ok: false, message: "Removing stored attachments is not available." };
  const removed = await backend.removeObject(row.storage_path);
  if (removed.error) return { ok: false, message: `Could not remove the file: ${removed.error.message}` };
  const gone = await backend.deleteRow(row.id);
  return gone.error ? { ok: false, message: `Could not remove the record: ${gone.error.message}` } : { ok: true };
}

export function validateAttachmentFile(file: Pick<AttachmentFileLike, "type" | "size">): string | null {
  if (!(ALLOWED_ATTACHMENT_MIME_TYPES as readonly string[]).includes(file.type)) return "Unsupported image format (use PNG, JPEG or WEBP).";
  if (!Number.isSafeInteger(file.size) || file.size <= 0) return "The image is empty.";
  if (file.size > MAX_ATTACHMENT_BYTE_SIZE) return "Image exceeds the 5 MB limit.";
  return null;
}

export function buildAttachmentPath(userId: string, id: string, mimeType: string): string {
  return attachmentPath(userId, id, mimeType);
}

/** Historical cutoff for Practice: a screenshot taken after the pass cursor / plan anchor would leak the future. */
export function practiceCutoffError(capturedAt: string, cutoffIso: string | null | undefined): string | null {
  if (!cutoffIso) return null;
  const captured = Date.parse(capturedAt);
  const cutoff = Date.parse(cutoffIso);
  if (!Number.isFinite(captured)) return "The capture time is not valid.";
  if (!Number.isFinite(cutoff)) return null;
  return captured > cutoff
    ? "This screenshot is dated after the Practice pass cursor. Use a chart captured at or before it."
    : null;
}

export type UploadResult =
  | { ok: true; attachment: PlanAttachment }
  | { ok: false; reason: "invalid" | "cutoff" | "upload" | "metadata"; message: string };

export interface UploadInput {
  planId: string;
  /** Owner collection; defaults to plans. `planId` is the owner id for every type. */
  ownerType?: string;
  file: AttachmentFileLike & Blob;
  capturedAt: string;
  /** Practice only: the pass cursor or plan anchor. */
  cutoffIso?: string | null;
  newId?: () => string;
}

/** Upload then insert metadata; the returned attachment is the only thing the caller may put on the plan. */
export async function uploadPlanAttachment(backend: AttachmentBackend, input: UploadInput): Promise<UploadResult> {
  const { file, planId, capturedAt } = input;
  const invalid = validateAttachmentFile(file);
  if (invalid) return { ok: false, reason: "invalid", message: invalid };
  const cutoff = practiceCutoffError(capturedAt, input.cutoffIso);
  if (cutoff) return { ok: false, reason: "cutoff", message: cutoff };
  const id = (input.newId ?? (() => crypto.randomUUID()))();
  const mime = file.type as AllowedAttachmentMimeType;
  const label = (file.name || "Chart Screenshot").replace(/\s+/g, " ").trim().slice(0, 80) || "Chart Screenshot";
  const path = buildAttachmentPath(backend.userId, id, mime);
  const up = await backend.upload(path, file, mime);
  if (up.error) return { ok: false, reason: "upload", message: `Upload failed: ${up.error.message}` };
  const row = await backend.insertRow({
    id, user_id: backend.userId, plan_id: planId, ...(input.ownerType && input.ownerType !== "plans" ? { owner_type: input.ownerType } : {}), kind: "chart_screenshot",
    storage_path: path, mime_type: mime, byte_size: file.size, label, captured_at: capturedAt,
  });
  if (row.error) return { ok: false, reason: "metadata", message: `Saving screenshot details failed: ${row.error.message}` };
  return {
    ok: true,
    attachment: { id, kind: "chart_screenshot", label, mime_type: mime, byte_size: file.size, storage_path: path, captured_at: capturedAt },
  };
}

/** What an <img> can show for an attachment: legacy base64 as is, stored files via a short-lived signed URL. */
export async function attachmentDisplayUrl(
  backend: Pick<AttachmentBackend, "signedUrl"> | null,
  attachment: Pick<PlanAttachment, "local_data_url" | "storage_path">,
): Promise<string | null> {
  if (attachment.storage_path && backend) {
    const signed = await backend.signedUrl(attachment.storage_path, PLAN_ATTACHMENT_URL_TTL_SECONDS);
    return signed.error ? null : signed.url;
  }
  return attachment.local_data_url ?? null;
}

/** The real backend for the signed-in browser, or null in local-only mode / signed out (caller keeps device-only storage). */
export async function getBrowserAttachmentBackend(): Promise<AttachmentBackend | null> {
  try {
    const mod = await import("./persistence/supabase-client.ts");
    if (!mod.supabaseEnv()) return null;
    const client = mod.getBrowserSupabaseClient();
    const { data } = await client.auth.getSession();
    const userId = data.session?.user?.id;
    if (!userId) return null;
    const bucket = () => client.storage.from(PLAN_ATTACHMENT_BUCKET);
    return {
      userId,
      upload: async (path, file, contentType) => {
        const res = await bucket().upload(path, file, { contentType, upsert: false });
        return { error: res.error ? { message: res.error.message } : null };
      },
      insertRow: async (row) => {
        const res = await client.from(PLAN_ATTACHMENT_TABLE).insert(row);
        return { error: res.error ? { message: res.error.message } : null };
      },
      listRows: async (ownerType, ownerId) => {
        const res = await client.from(PLAN_ATTACHMENT_TABLE).select("id,kind,label,mime_type,byte_size,storage_path,captured_at")
          .eq("plan_id", ownerId).eq("owner_type", ownerType).order("created_at", { ascending: true });
        return { rows: (res.data ?? []) as StoredAttachmentRow[], error: res.error ? { message: res.error.message } : null };
      },
      removeObject: async (path) => {
        const res = await bucket().remove([path]);
        return { error: res.error ? { message: res.error.message } : null };
      },
      deleteRow: async (id) => {
        const res = await client.from(PLAN_ATTACHMENT_TABLE).delete().eq("id", id);
        return { error: res.error ? { message: res.error.message } : null };
      },
      signedUrl: async (path, expiresIn) => {
        const res = await bucket().createSignedUrl(path, expiresIn);
        return { url: res.data?.signedUrl ?? null, error: res.error ? { message: res.error.message } : null };
      },
    };
  } catch {
    return null;
  }
}
