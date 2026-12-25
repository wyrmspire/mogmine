// POST /api/v1/swipe/judgments — save one swipe-trainer judgment to the
// durable store (MogSort proposals/2026-12-25-trainer-durable-store-design.md).
// The judge is Chris signed in: the request carries his Supabase session
// token, and every query runs as him through a per-request client, so RLS
// on mogmine_swipe_* is the wall. The demo trainer screen never calls
// this route; its answers stay on the device (lib/swipe-trainer-store.ts).
// The migration is prepared, not applied: until it lands, this fails
// closed as unavailable. DELETE takes one judgment back (undo).
import { createClient } from "@supabase/supabase-js";
import { deleteSwipeJudgment, parseSwipeJudgmentInput, saveSwipeJudgment } from "@/lib/swipe/server";
import type { SwipeDb } from "@/lib/swipe/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function fail(status: number, code: string, message: string): Response {
  return Response.json({ ok: false, error: { code, message } }, { status, headers: { "Cache-Control": "no-store" } });
}

/** A data client that acts as the signed-in caller, or null when this deployment has no Supabase config. */
async function callerDb(request: Request): Promise<{ db: SwipeDb; userId: string } | Response> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim();
  if (!url || !anonKey || !token) return fail(401, "unauthorized", "Sign in and send your session token.");
  const client = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data, error } = await client.auth.getUser(token);
  if (error || !data.user) return fail(401, "unauthorized", "That session token is not a signed-in user.");
  return { db: client as unknown as SwipeDb, userId: data.user.id };
}

async function readJson(request: Request): Promise<unknown | Response> {
  try {
    return await request.json();
  } catch {
    return fail(400, "bad_json", "Body must be a JSON object.");
  }
}

export async function POST(request: Request) {
  const caller = await callerDb(request);
  if (caller instanceof Response) return caller;
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const parsed = parseSwipeJudgmentInput(body);
  if (!parsed.ok) return fail(parsed.status === 400 ? 400 : 422, parsed.code, parsed.message);
  const saved = await saveSwipeJudgment(caller.db, caller.userId, parsed.value);
  if (!saved.ok) return fail(saved.status === 502 ? 503 : saved.status, saved.code, saved.message);
  return Response.json({ ok: true, data: saved.value }, { headers: { "Cache-Control": "no-store" } });
}

export async function DELETE(request: Request) {
  const caller = await callerDb(request);
  if (caller instanceof Response) return caller;
  const body = (await readJson(request)) as Record<string, unknown> | Response;
  if (body instanceof Response) return body;
  const deck_id = typeof body?.deck_id === "string" ? body.deck_id.trim() : "";
  const deck_version = typeof body?.deck_version === "string" ? body.deck_version.trim() : "";
  const card_id = typeof body?.card_id === "string" ? body.card_id.trim() : "";
  if (!deck_id || !/^[0-9a-f]{64}$/.test(deck_version) || !card_id) {
    return fail(400, "invalid", "deck_id, deck_version and card_id are required.");
  }
  const removed = await deleteSwipeJudgment(caller.db, { deck_id, deck_version, card_id });
  if (!removed.ok) return fail(removed.status === 502 ? 503 : removed.status, removed.code, removed.message);
  return Response.json({ ok: true, data: removed.value }, { headers: { "Cache-Control": "no-store" } });
}
