// GET /api/v1/swipe/lab — the signed-in owner's swipe decks and how far each one has got. Counts only, never an answer.
import { callerSessionClient } from "@/lib/agent/server-auth";
import type { SwipeReadDb } from "@/lib/swipe/deck-read";
import { readSwipeLabDecks } from "@/lib/swipe/lab-read";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const answer = (status: number, body: unknown) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function GET(request: Request) {
  const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim() || null;
  const session = await callerSessionClient(token);
  if ("error" in session) return answer(401, { ok: false, error: { code: "unauthorized", message: "Sign in and send your session token." } });
  const read = await readSwipeLabDecks(session.client as unknown as SwipeReadDb, session.userId);
  if (!read.ok) return answer(503, { ok: false, error: { code: "swipe_unavailable", message: read.message } });
  return answer(200, { ok: true, data: read.value });
}
