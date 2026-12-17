import { agentOk } from "@/lib/agent/http";
import { authenticateAgent, defaultAgentDeps, recordAgentUse, sharedWriteLimiter } from "@/lib/agent/server-auth";
import { discardPendingUpload } from "@/lib/agent/attachment-storage";
import { attachmentKit, failResponse, json } from "@/lib/agent/attachment-route-kit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Abandons a `pending` screenshot upload: removes the uploaded object if one reached storage. No metadata
 * row exists for a pending upload, so ready attachments are never touched (docs/35 §4).
 */
export async function POST(request: Request) {
  const deps = defaultAgentDeps();
  if (!deps) return failResponse(503, "unavailable", "Attachments are not configured.");
  const auth = await authenticateAgent(request, deps, sharedWriteLimiter);
  if (!auth.ok) return new Response(JSON.stringify(auth.body), { status: auth.status, headers: auth.headers });
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const id = typeof body?.id === "string" ? body.id.trim() : "";
  const mimeType = typeof body?.mime_type === "string" ? body.mime_type.trim() : "";
  const kit = attachmentKit(deps, auth.ctx);
  const result = await discardPendingUpload(kit.objects, { userId: auth.ctx.userId, id, mime_type: mimeType, db: kit.db });
  if (!result.ok) return failResponse(result.code === "invalid" ? 422 : result.code === "conflict" ? 409 : 503, result.code === "invalid" ? "invalid" : result.code === "conflict" ? "conflict" : "unavailable", result.message);
  await recordAgentUse(deps, auth.ctx, { method: "POST", path: "/api/v1/attachments/discard", status: 200, outcome: "ok", recordType: "plan_attachment", recordId: id });
  return json(agentOk({ discarded: id }));
}
