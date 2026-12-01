import { createClient } from "@supabase/supabase-js";
import { agentFail, agentOk } from "@/lib/agent/http";
import { authenticateAgent, defaultAgentDeps, recordAgentUse, sharedReadLimiter } from "@/lib/agent/server-auth";
import { isOwnerPath, PLAN_ATTACHMENT_BUCKET, PLAN_ATTACHMENT_TABLE, PLAN_ATTACHMENT_URL_TTL_SECONDS } from "@/lib/agent/plan-attachment-storage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const deps = defaultAgentDeps();
  if (!deps) return new Response(JSON.stringify(agentFail(503, "unavailable", "Plan attachments are not configured.")), { status: 503 });
  const auth = await authenticateAgent(request, deps, sharedReadLimiter);
  if (!auth.ok) return new Response(JSON.stringify(auth.body), { status: auth.status, headers: auth.headers });
  const path = new URL(request.url).searchParams.get("path")?.trim() ?? "";
  if (!isOwnerPath(path, auth.ctx.userId)) return new Response(JSON.stringify(agentFail(404, "not_found", "Attachment not found.")), { status: 404 });
  const found = await auth.ctx.db.from(PLAN_ATTACHMENT_TABLE).select("storage_path").eq("storage_path", path).maybeSingle();
  if (found.error || !found.data) return new Response(JSON.stringify(agentFail(404, "not_found", "Attachment not found.")), { status: 404 });
  const storage = createClient(deps.env.url!, deps.env.serviceKey!, { auth: { persistSession: false } }).storage.from(PLAN_ATTACHMENT_BUCKET);
  const signed = await storage.createSignedUrl(path, PLAN_ATTACHMENT_URL_TTL_SECONDS);
  if (signed.error || !signed.data?.signedUrl) return new Response(JSON.stringify(agentFail(503, "unavailable", "Could not authorize read.")), { status: 503 });
  await recordAgentUse(deps, auth.ctx, { method: "GET", path: "/api/v1/plan-attachments/read", status: 200, outcome: "ok", recordType: "plan_attachment" });
  return new Response(JSON.stringify(agentOk({ signed_url: signed.data.signedUrl, expires_in: PLAN_ATTACHMENT_URL_TTL_SECONDS })), { status: 200, headers: { "content-type": "application/json" } });
}
