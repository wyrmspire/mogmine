// Shared wiring for the owner-typed attachment routes (server only).
import { createClient } from "@supabase/supabase-js";
import { agentFail, type AgentResponse } from "./http.ts";
import { attachmentDbFrom, commandsOwnerExists, type AttachmentObjects, type OwnerExists } from "./attachment-storage.ts";
import { PLAN_ATTACHMENT_BUCKET } from "./plan-attachment-storage.ts";
import { createJournalCommands } from "../commands/journal-commands.ts";
import { eyeItemExists, type EyeDb } from "../eye/server.ts";
import { swipeDeckExists, type SwipeDb } from "../swipe/server.ts";
import { createMemoryCandleStore } from "../persistence/local-adapter.ts";
import { createSupabaseAdapter } from "../persistence/supabase-adapter.ts";
import type { AgentAuth, AgentServerDeps } from "./server-auth.ts";

type AgentContext = Extract<AgentAuth, { ok: true }>["ctx"];

// The attachment routes build AgentResponse envelopes (agentOk / agentFail),
// like every other agent handler. They must be unwrapped the way
// lib/agent/handle.ts responds - body at the top level, envelope status as
// the HTTP status. Serializing the envelope itself (the old behaviour) made
// every success arrive as HTTP 200 with {status, body, headers} as the JSON
// body, which no client written against the documented {ok, data} shape
// could read - one of the two reasons the docs/35 pipeline never completed
// an upload in production (the other was the missing table grant,
// 20261218140351).
export const json = (response: AgentResponse) => new Response(JSON.stringify(response.body), { status: response.status, headers: { "content-type": "application/json", ...response.headers } });
export const failResponse = (status: number, code: Parameters<typeof agentFail>[1], message: string) => json(agentFail(status, code, message));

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
  const journalOwnerExists = commandsOwnerExists(commands as never);
  // eye_items is not a journal collection: the owner exists when the token's
  // user has an EYE item with that id. Table access stays in lib/eye/server
  // (guard #185a: lib/agent never queries a journal table directly); the
  // agent's database handle acts as the owner, so RLS scopes the check.
  const ownerExists: OwnerExists = async (ownerType, ownerId) => {
    if (ownerType === "eye_items") return eyeItemExists(ctx.db as unknown as EyeDb, ownerId);
    // swipe_decks is not a journal collection either: the owner exists when
    // a mogmine_swipe_decks row carries this "<deck_id>:<deck_version>".
    if (ownerType === "swipe_decks") return swipeDeckExists(ctx.db as unknown as SwipeDb, ownerId);
    return journalOwnerExists(ownerType, ownerId);
  };
  return { bucket, objects, db: attachmentDbFrom(ctx.db as unknown as { from(t: string): unknown }), ownerExists };
}
