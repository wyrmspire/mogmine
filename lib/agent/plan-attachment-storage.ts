import { ALLOWED_ATTACHMENT_MIME_TYPES, MAX_ATTACHMENT_BYTE_SIZE } from "../plan-attachments.ts";

export const PLAN_ATTACHMENT_BUCKET = "mogmine-plan-attachments";
export const PLAN_ATTACHMENT_URL_TTL_SECONDS = 300;
/** Supabase signed upload tokens have a fixed two-hour lifetime. */
export const PLAN_ATTACHMENT_UPLOAD_TTL_SECONDS = 7200;
export const PLAN_ATTACHMENT_TABLE = "mogmine_plan_attachments";

export interface PlanAttachmentStorage {
  createSignedUploadUrl(path: string): Promise<{ token: string } | { error: string }>;
  createSignedUrl(path: string, expiresIn: number): Promise<{ signedUrl: string } | { error: string }>;
}

export interface PlanAttachmentMetadata {
  id: string;
  user_id: string;
  plan_id: string;
  kind: "chart_screenshot";
  storage_path: string;
  mime_type: (typeof ALLOWED_ATTACHMENT_MIME_TYPES)[number];
  byte_size: number;
  captured_at: string;
  created_at: string;
  label: string;
  timeframe: string | null;
}

/**
 * Attachment ids are UUIDs, matching `mogmine_plan_attachments.id uuid`. They also become a storage path
 * segment, so the format rules out `/`, `.` and `..` as well.
 */
export function isSafeAttachmentId(id: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}

export function attachmentPath(userId: string, attachmentId: string, mimeType: string): string {
  if (!isSafeAttachmentId(attachmentId)) throw new Error("unsafe attachment id");
  const extension = mimeType === "image/png" ? "png" : mimeType === "image/webp" ? "webp" : "jpg";
  return `${userId}/${attachmentId}.${extension}`;
}

export function validAttachmentInput(input: { mimeType: string; byteSize: number }): input is { mimeType: (typeof ALLOWED_ATTACHMENT_MIME_TYPES)[number]; byteSize: number } {
  return (ALLOWED_ATTACHMENT_MIME_TYPES as readonly string[]).includes(input.mimeType)
    && Number.isSafeInteger(input.byteSize) && input.byteSize > 0 && input.byteSize <= MAX_ATTACHMENT_BYTE_SIZE;
}

export function isOwnerPath(path: string, userId: string): boolean {
  return path.startsWith(`${userId}/`) && path.length > userId.length + 1
    && !path.split("/").some((part) => !part || part === "." || part === "..");
}
