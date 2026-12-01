import { agentOk } from "@/lib/agent/http";
import { authenticateAgent, defaultAgentDeps, recordAgentUse, sharedWriteLimiter } from "@/lib/agent/server-auth";
import { deleteAttachment } from "@/lib/agent/attachment-storage";
import { attachmentKit, failResponse, json } from "@/lib/agent/attachment-route-kit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Deletes one attachment by id: the row deletion is authoritative; the response reports whether the stored object was also removed. The id must belong to the caller. */
export async function POST(request: Request) {
  const deps = defaultAgentDeps();
  if (!deps) return failResponse(503, "unavailable", "Attachments are not configured.");
  const auth = await authenticateAgent(request, deps, sharedWriteLimiter);
  if (!auth.ok) return new Response(JSON.stringify(auth.body), { status: auth.status, headers: auth.headers });
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const id = typeof body?.id === "string" ? body.id.trim() : "";
  const kit = attachmentKit(deps, auth.ctx);
  const result = await deleteAttachment(kit.db, kit.objects, id);
  if (!result.ok) return failResponse(result.code === "not_found" ? 404 : result.code === "invalid" ? 422 : 503, result.code === "not_found" ? "not_found" : result.code === "invalid" ? "invalid" : "unavailable", result.message);
  await recordAgentUse(deps, auth.ctx, { method: "POST", path: "/api/v1/attachments/delete", status: 200, outcome: "ok", recordType: "plan_attachment", recordId: id });
  return json(agentOk({ deleted: id, object_removed: result.object_removed, ...(result.object_error ? { object_error: result.object_error } : {}) }));
}
