import { agentFail, agentOk } from "@/lib/agent/http";
import { authenticateAgent, defaultAgentDeps, recordAgentUse, sharedWriteLimiter } from "@/lib/agent/server-auth";
import { confirmAttachmentUpload } from "@/lib/agent/attachment-storage";
import { attachmentKit } from "@/lib/agent/attachment-route-kit";
import { isSafeAttachmentId, validAttachmentInput } from "@/lib/agent/plan-attachment-storage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Plan screenshot upload, phase 2 (`ready`): verifies the object uploaded via /api/v1/plan-attachments/upload
 * is in storage and only then writes the metadata row (owner_type "plans"). Until confirmed the attachment
 * stays `pending` and invisible (docs/35 §4).
 */
export async function POST(request: Request) {
  const deps = defaultAgentDeps();
  if (!deps) return new Response(JSON.stringify(agentFail(503, "unavailable", "Plan attachments are not configured.")), { status: 503 });
  const auth = await authenticateAgent(request, deps, sharedWriteLimiter);
  if (!auth.ok) return new Response(JSON.stringify(auth.body), { status: auth.status, headers: auth.headers });
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const planId = typeof body?.plan_id === "string" ? body.plan_id.trim() : "";
  const attachmentId = typeof body?.id === "string" ? body.id.trim() : "";
  const mimeType = typeof body?.mime_type === "string" ? body.mime_type : "";
  const byteSize = typeof body?.byte_size === "number" ? body.byte_size : NaN;
  const capturedAt = typeof body?.captured_at === "string" && Number.isFinite(Date.parse(body.captured_at)) ? body.captured_at : "";
  if (!planId || !isSafeAttachmentId(attachmentId) || !capturedAt || !validAttachmentInput({ mimeType, byteSize })) {
    return new Response(JSON.stringify(agentFail(422, "invalid", "id (a UUID), plan_id, captured_at, mime_type and byte_size are required.")), { status: 422 });
  }
  const kit = attachmentKit(deps, auth.ctx);
  const confirmed = await confirmAttachmentUpload({
    db: kit.db, objects: kit.objects, ownerExists: kit.ownerExists, userId: auth.ctx.userId, owner_type: "plans", owner_id: planId,
    id: attachmentId, mime_type: mimeType, byte_size: byteSize, captured_at: capturedAt,
    label: typeof body?.label === "string" ? body.label : undefined, timeframe: typeof body?.timeframe === "string" ? body.timeframe : null,
  });
  if (!confirmed.ok) {
    const status = confirmed.code === "not_found" ? 404 : confirmed.code === "invalid" ? 422 : confirmed.code === "pending" ? 409 : 503;
    const code = confirmed.code === "not_found" ? "not_found" : confirmed.code === "invalid" ? "invalid" : confirmed.code === "pending" ? "conflict" : "unavailable";
    return new Response(JSON.stringify(agentFail(status, code, confirmed.message)), { status });
  }
  await recordAgentUse(deps, auth.ctx, { method: "POST", path: "/api/v1/plan-attachments/confirm", status: 200, outcome: "ok", recordType: "plan_attachment", recordId: attachmentId });
  return new Response(JSON.stringify(agentOk({ attachment_id: confirmed.attachment_id, status: confirmed.status })), { status: 200, headers: { "content-type": "application/json" } });
}
