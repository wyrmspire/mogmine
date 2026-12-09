// Server only. The Supabase side of the position-alert inbox. Uses the service-role key, which never
// leaves the server. Rows land in `mogmine_tv_position_events` in the generic journal shape
// (user_id, id, record jsonb) so the agent API reads them through the normal records plumbing.
import { createClient } from "@supabase/supabase-js";
import type { TvPositionEvent } from "./events.ts";
import type { TvPositionWriter } from "./handler.ts";

const TABLE = "mogmine_tv_position_events";

/**
 * Decide who owns staged position events, from the distinct users holding a live agent token.
 * An explicit TV_POSITION_OWNER_USER_ID wins when it names one of those users (production's
 * split journals mean several users hold tokens, so the bare single-owner rule cannot pick
 * between them). A configured id that holds no live token fails closed, exactly like the
 * ambiguous case: stage nothing rather than stage events into the wrong journal. Without the
 * variable, the owner is the one distinct token holder; zero or several holders fail closed.
 */
export function resolveTvPositionOwner(configuredUserId: string | null, liveTokenUserIds: Iterable<string>): string | null {
  const owners = new Set([...liveTokenUserIds].map((id) => String(id)));
  const configured = configuredUserId?.trim();
  if (configured) return owners.has(configured) ? configured : null;
  return owners.size === 1 ? [...owners][0] : null;
}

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
      const configured = process.env.TV_POSITION_OWNER_USER_ID?.trim() || null;
      let query = db.from("mogmine_agent_tokens").select("user_id").is("revoked_at", null).limit(100);
      // With an explicit owner configured, only that user's tokens matter; ask for them directly
      // so a crowded token table cannot push the configured owner past the row limit.
      if (configured) query = query.eq("user_id", configured);
      const rows = check(await query, "owner read");
      return resolveTvPositionOwner(configured, (rows ?? []).map((row) => String(row.user_id)));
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
