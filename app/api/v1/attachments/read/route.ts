import { agentOk } from "@/lib/agent/http";
import { authenticateAgent, defaultAgentDeps, recordAgentUse, sharedReadLimiter } from "@/lib/agent/server-auth";
import { isOwnerType, listAttachments } from "@/lib/agent/attachment-storage";
import { attachmentKit, failResponse, json } from "@/lib/agent/attachment-route-kit";
import { PLAN_ATTACHMENT_URL_TTL_SECONDS } from "@/lib/agent/plan-attachment-storage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Lists an owner's attachments with short-lived signed URLs: ?owner_type=journal_entries&owner_id=... */
export async function GET(request: Request) {
  const deps = defaultAgentDeps();
  if (!deps) return failResponse(503, "unavailable", "Attachments are not configured.");
  const auth = await authenticateAgent(request, deps, sharedReadLimiter);
  if (!auth.ok) return new Response(JSON.stringify(auth.body), { status: auth.status, headers: auth.headers });
  const params = new URL(request.url).searchParams;
  const ownerType = params.get("owner_type");
  const ownerId = params.get("owner_id")?.trim() ?? "";
  if (!isOwnerType(ownerType) || !ownerId) return failResponse(422, "invalid", "owner_type and owner_id are required.");
  const kit = attachmentKit(deps, auth.ctx);
  const listed = await listAttachments(kit.db, { owner_type: ownerType, owner_id: ownerId });
  if (!listed.ok) return failResponse(503, "unavailable", listed.message);
  const attachments = await Promise.all(listed.attachments.map(async (row) => {
    const signed = await kit.bucket.createSignedUrl(row.storage_path, PLAN_ATTACHMENT_URL_TTL_SECONDS);
    return { ...row, signed_url: signed.data?.signedUrl ?? null };
  }));
  await recordAgentUse(deps, auth.ctx, { method: "GET", path: "/api/v1/attachments/read", status: 200, outcome: "ok", recordType: "plan_attachment" });
  return json(agentOk({ attachments, expires_in: PLAN_ATTACHMENT_URL_TTL_SECONDS }));
}
