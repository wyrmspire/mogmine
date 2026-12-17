import { agentOk } from "@/lib/agent/http";
import { authenticateAgent, defaultAgentDeps, recordAgentUse, sharedWriteLimiter } from "@/lib/agent/server-auth";
import { confirmAttachmentUpload, isOwnerType } from "@/lib/agent/attachment-storage";
import { attachmentKit, failResponse, json } from "@/lib/agent/attachment-route-kit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Owner-typed screenshot upload, phase 2 (`ready`): after the caller has uploaded the object with the token
 * from POST /api/v1/attachments/upload, this verifies the object is in storage and only then writes the
 * metadata row. While unconfirmed the attachment stays `pending` and invisible (docs/35 §4).
 */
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
  const confirmed = await confirmAttachmentUpload({
    db: kit.db, objects: kit.objects, ownerExists: kit.ownerExists, userId: auth.ctx.userId, owner_type: body.owner_type, owner_id: str("owner_id"),
    id: str("id"), mime_type: str("mime_type"), byte_size: body.byte_size, captured_at: capturedAt, label: str("label") || undefined, timeframe: str("timeframe") || null,
  });
  if (!confirmed.ok) {
    return failResponse(
      confirmed.code === "not_found" ? 404 : confirmed.code === "invalid" ? 422 : confirmed.code === "pending" || confirmed.code === "conflict" ? 409 : 503,
      confirmed.code === "not_found" ? "not_found" : confirmed.code === "invalid" ? "invalid" : confirmed.code === "pending" || confirmed.code === "conflict" ? "conflict" : "unavailable",
      confirmed.message,
    );
  }
  await recordAgentUse(deps, auth.ctx, { method: "POST", path: "/api/v1/attachments/confirm", status: 200, outcome: "ok", recordType: "plan_attachment", recordId: str("id") });
  return json(agentOk({ attachment_id: confirmed.attachment_id, status: confirmed.status, ...(confirmed.already_confirmed ? { already_confirmed: true } : {}) }));
}
