// Server only. The Supabase side of the position-alert inbox. Uses the service-role key, which never
// leaves the server. Rows land in `mogmine_tv_position_events` in the generic journal shape
// (user_id, id, record jsonb) so the agent API reads them through the normal records plumbing.
import { createClient } from "@supabase/supabase-js";
import type { TvPositionEvent } from "./events.ts";
import type { TvPositionWriter } from "./handler.ts";

const TABLE = "mogmine_tv_position_events";

function check<T>(response: { data: T; error: { message: string } | null }, what: string): T {
  if (response.error) throw new Error(`Position event ${what} failed: ${response.error.message}`);
  return response.data;
}

/** `null` when the server has no Supabase URL or service-role key. */
export function createTvPositionStore(): TvPositionWriter | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) return null;
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  return {
    async resolveOwnerUserId() {
      // Single-owner deployment: the owner is the one distinct user holding a live agent token.
      // Zero or several owners means the deployment is not the one this inbox was built for: refuse.
      const rows = check(
        await db.from("mogmine_agent_tokens").select("user_id").is("revoked_at", null).limit(100),
        "owner read",
      );
      const owners = new Set((rows ?? []).map((row) => String(row.user_id)));
      return owners.size === 1 ? [...owners][0] : null;
    },
    async findRecentEventId(userId, bodyHash, sinceIso) {
      const rows = check(
        await db.from(TABLE).select("id")
          .eq("user_id", userId).eq("body_hash", bodyHash).gte("received_at", sinceIso)
          .order("received_at", { ascending: false }).limit(1),
        "dedupe read",
      );
      return rows?.[0]?.id ? String(rows[0].id) : null;
    },
    async insertEvent(event: TvPositionEvent) {
      check(
        await db.from(TABLE).insert({ user_id: event.user_id, id: event.id, record: event }),
        "event write",
      );
    },
  };
}
