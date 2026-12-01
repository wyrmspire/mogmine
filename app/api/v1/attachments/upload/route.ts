import { agentOk } from "@/lib/agent/http";
import { authenticateAgent, defaultAgentDeps, recordAgentUse, sharedWriteLimiter } from "@/lib/agent/server-auth";
import { saveAttachment, isOwnerType } from "@/lib/agent/attachment-storage";
import { attachmentKit, failResponse, json } from "@/lib/agent/attachment-route-kit";
import { PLAN_ATTACHMENT_BUCKET, PLAN_ATTACHMENT_UPLOAD_TTL_SECONDS } from "@/lib/agent/plan-attachment-storage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Owner-typed screenshot upload: verifies the owner, records metadata, returns a signed upload token. */
export async function POST(request: Request) {
  const deps = defaultAgentDeps();
  if (!deps) return failResponse(503, "unavailable", "Attachments are not configured.");
  const auth = await authenticateAgent(request, deps, sharedWriteLimiter);
  if (!auth.ok) return new Response(JSON.stringify(auth.body), { status: auth.status, headers: auth.headers });
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const str = (k: string) => (typeof body?.[k] === "string" ? (body[k] as string).trim() : "");
  const capturedAt = Number.isFinite(Date.parse(str("captured_at"))) ? str("captured_at") : "";
  if (!isOwnerType(body?.owner_type) || !str("owner_id") || !capturedAt || typeof body?.byte_size !== "number") {
    return failResponse(422, "invalid", "owner_type, owner_id, id (a UUID), captured_at, mime_type and byte_size are required.");
  }
  const kit = attachmentKit(deps, auth.ctx);
  const saved = await saveAttachment({
    db: kit.db, ownerExists: kit.ownerExists, userId: auth.ctx.userId, owner_type: body.owner_type, owner_id: str("owner_id"),
    id: str("id"), mime_type: str("mime_type"), byte_size: body.byte_size, captured_at: capturedAt, label: str("label") || undefined, timeframe: str("timeframe") || null,
  });
  if (!saved.ok) return failResponse(saved.code === "not_found" ? 404 : saved.code === "invalid" ? 422 : 409, saved.code === "not_found" ? "not_found" : saved.code === "invalid" ? "invalid" : "conflict", saved.message);
  const signed = await kit.bucket.createSignedUploadUrl(saved.storage_path);
  if (signed.error || !signed.data?.token) {
    await kit.db.deleteById(str("id"));
    return failResponse(503, "unavailable", signed.error?.message ?? "Could not authorize upload.");
  }
  await recordAgentUse(deps, auth.ctx, { method: "POST", path: "/api/v1/attachments/upload", status: 200, outcome: "ok", recordType: "plan_attachment", recordId: str("id") });
  return json(agentOk({ bucket: PLAN_ATTACHMENT_BUCKET, path: saved.storage_path, token: signed.data.token, expires_in: PLAN_ATTACHMENT_UPLOAD_TTL_SECONDS }));
}
