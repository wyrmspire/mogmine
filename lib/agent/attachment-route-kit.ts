// Shared wiring for the owner-typed attachment routes (server only).
import { createClient } from "@supabase/supabase-js";
import { agentFail } from "./http.ts";
import { attachmentDbFrom, commandsOwnerExists, type AttachmentObjects } from "./attachment-storage.ts";
import { PLAN_ATTACHMENT_BUCKET } from "./plan-attachment-storage.ts";
import { createJournalCommands } from "../commands/journal-commands.ts";
import { createMemoryCandleStore } from "../persistence/local-adapter.ts";
import { createSupabaseAdapter } from "../persistence/supabase-adapter.ts";
import type { AgentAuth, AgentServerDeps } from "./server-auth.ts";

type AgentContext = Extract<AgentAuth, { ok: true }>["ctx"];

export const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
export const failResponse = (status: number, code: Parameters<typeof agentFail>[1], message: string) => json(agentFail(status, code, message), status);

export function attachmentKit(deps: AgentServerDeps, ctx: AgentContext) {
  const commands = createJournalCommands(createSupabaseAdapter({ client: ctx.db, candles: createMemoryCandleStore() }).repositories, ctx.userId);
  const bucket = createClient(deps.env.url!, deps.env.serviceKey!, { auth: { persistSession: false } }).storage.from(PLAN_ATTACHMENT_BUCKET);
  const objects: AttachmentObjects = {
    upload: async (path, body, contentType) => { const r = await bucket.upload(path, body, { contentType, upsert: false }); return { error: r.error ? { message: r.error.message } : null }; },
    remove: async (path) => { const r = await bucket.remove([path]); return { error: r.error ? { message: r.error.message } : null }; },
    exists: async (path) => {
      const slash = path.lastIndexOf("/");
      const dir = slash >= 0 ? path.slice(0, slash) : "";
      const name = slash >= 0 ? path.slice(slash + 1) : path;
      const r = await bucket.list(dir, { search: name });
      return { exists: (r.data ?? []).some((entry) => entry.name === name), error: r.error ? { message: r.error.message } : null };
    },
  };
  return { bucket, objects, db: attachmentDbFrom(ctx.db as unknown as { from(t: string): unknown }), ownerExists: commandsOwnerExists(commands as never) };
}
