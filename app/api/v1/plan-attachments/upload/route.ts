import { createClient } from "@supabase/supabase-js";
import { agentFail, agentOk } from "@/lib/agent/http";
import { createJournalCommands } from "@/lib/commands/journal-commands";
import { createMemoryCandleStore } from "@/lib/persistence/local-adapter";
import { createSupabaseAdapter } from "@/lib/persistence/supabase-adapter";
import { authenticateAgent, defaultAgentDeps, recordAgentUse, sharedWriteLimiter } from "@/lib/agent/server-auth";
import { attachmentPath, isSafeAttachmentId, PLAN_ATTACHMENT_BUCKET, PLAN_ATTACHMENT_TABLE, PLAN_ATTACHMENT_UPLOAD_TTL_SECONDS, validAttachmentInput } from "@/lib/agent/plan-attachment-storage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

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
  // The plan must exist in this owner's journal before anything is signed or stored.
  const commands = createJournalCommands(createSupabaseAdapter({ client: auth.ctx.db, candles: createMemoryCandleStore() }).repositories, auth.ctx.userId);
  const plan = await commands.read("plans", planId);
  if (!plan.ok) return new Response(JSON.stringify(agentFail(404, "not_found", "No plan with that plan_id in this journal.")), { status: 404 });
  const path = attachmentPath(auth.ctx.userId, attachmentId, mimeType);
  const storage = createClient(deps.env.url!, deps.env.serviceKey!, { auth: { persistSession: false } }).storage.from(PLAN_ATTACHMENT_BUCKET);
  const signed = await storage.createSignedUploadUrl(path);
  if (signed.error || !signed.data?.token) return new Response(JSON.stringify(agentFail(503, "unavailable", signed.error?.message ?? "Could not authorize upload.")), { status: 503 });
  const row = { id: attachmentId, user_id: auth.ctx.userId, plan_id: planId, kind: "chart_screenshot", storage_path: path, mime_type: mimeType, byte_size: byteSize, label: typeof body?.label === "string" ? body.label.slice(0, 80) : "Chart Screenshot", timeframe: typeof body?.timeframe === "string" ? body.timeframe.slice(0, 20) : null, captured_at: capturedAt };
  const table = auth.ctx.db.from(PLAN_ATTACHMENT_TABLE) as unknown as {
    insert(value: Record<string, unknown>): PromiseLike<{ error: { message: string } | null }>;
  };
  const inserted = await table.insert(row);
  if (inserted.error) return new Response(JSON.stringify(agentFail(409, "conflict", "Attachment metadata already exists or could not be saved.")), { status: 409 });
  await recordAgentUse(deps, auth.ctx, { method: "POST", path: "/api/v1/plan-attachments/upload", status: 200, outcome: "ok", recordType: "plan_attachment", recordId: attachmentId });
  return new Response(JSON.stringify(agentOk({ bucket: PLAN_ATTACHMENT_BUCKET, path, token: signed.data.token, expires_in: PLAN_ATTACHMENT_UPLOAD_TTL_SECONDS })), { status: 200, headers: { "content-type": "application/json" } });
}
